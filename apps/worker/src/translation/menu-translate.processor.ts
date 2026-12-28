import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

import { type LlmClient, translateTexts } from '@radd/ai';
import {
  type DbHandle,
  type DbTransaction,
  GlossaryRepository,
  insertAuditLog,
  type MenuTranslationsWritten,
  MenuTranslationsRepository,
  withTenant,
} from '@radd/db';
import {
  menuTexts,
  type QueuePayload,
  QUEUES,
  type TranslationFailure,
  type TranslationResult,
} from '@radd/shared';

import { logAiCalls, translationFailure } from '../ai/ai-calls';
import { LLM_CLIENT } from '../ai/ai.module';
import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { ReportingWorkerHost } from '../processors/reporting-worker-host';

type Payload = QueuePayload<'ai.translate'>;

const ACTIONS = {
  menu_category: 'menu.category.translate',
  menu_item: 'menu.item.translate',
  modifier_group: 'menu.modifier_group.translate',
} as const;

/** Tells the queue to try again; what was translated is kept, and only the rest is asked for. */
class TranslationNotDone extends Error {
  override readonly name = 'TranslationNotDone';
}

/**
 * `ai.translate` (P6-T04.a, ADR-079): fills the empty languages of a restaurant's menu, on the
 * owner's word. No transaction is open while a model answers. What is written later is checked again:
 * a text that anyone changed meanwhile is left alone. Diners see it at the next publish.
 *
 * The job's result is what the API shows (`GET …/translate/{id}`). `translated` counts over all
 * attempts, since an earlier one keeps its count in the job.
 */
@Processor('ai.translate', { concurrency: QUEUES['ai.translate'].concurrency })
export class MenuTranslateProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(MenuTranslateProcessor.name);
  private readonly menu = new MenuTranslationsRepository();
  private readonly glossary = new GlossaryRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {
    super();
  }

  async process(job: Job): Promise<TranslationResult> {
    const parsed = QUEUES['ai.translate'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid ai.translate payload');
    const at = parsed.data;
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const earlier = typeof job.progress === 'number' ? job.progress : 0;

    const { texts, confirmedDishes, terms } = await withTenant(
      this.handle.db,
      at.organizationId,
      async () => ({
        ...menuTexts(await this.menu.read(at.restaurantId, at), at.targetLocales, at),
        terms: await this.glossary.list(at.restaurantId),
      }),
    );
    const { calls, translated, asked, failure } = await translateTexts({
      llm: this.llm,
      config: this.env,
      organizationId: at.organizationId,
      texts,
      glossary: terms,
    });
    logAiCalls(this.logger, { restaurantId: at.restaurantId }, calls);
    const written = await withTenant(this.handle.db, at.organizationId, async (tx) => {
      const result = await this.menu.write(at.restaurantId, translated, at);
      await this.audit(tx, at, result);
      return result.written;
    });
    const total = earlier + written;
    if (failure?.temporary === true && !lastAttempt) {
      await job.updateProgress(total);
      throw new TranslationNotDone('the AI service did not answer');
    }
    const result = {
      translated: total,
      left: asked - written,
      confirmedDishes,
      failure: failure && (translationFailure(failure) satisfies TranslationFailure),
    };
    this.logger.log({ restaurantId: at.restaurantId, ...result }, 'a menu was translated');
    return result;
  }

  /** One entry for each dish, category and group, so that its history is complete. */
  private async audit(
    tx: DbTransaction,
    { organizationId, restaurantId }: Payload,
    { entities, invalidated }: MenuTranslationsWritten,
  ): Promise<void> {
    const entry = {
      organizationId,
      restaurantId,
      actorType: 'system' as const,
      actorId: null,
      ipHash: null,
      requestId: null,
    };
    for (const { entityType, id, before, after } of entities) {
      const action = ACTIONS[entityType];
      await insertAuditLog(tx, { ...entry, action, entityType, entityId: id, before, after });
    }
    for (const { id, confirmedAt } of invalidated) {
      await insertAuditLog(tx, {
        ...entry,
        action: 'menu.item.allergens_invalidated',
        entityType: 'menu_item',
        entityId: id,
        before: { allergensConfirmedAt: confirmedAt.toISOString(), allergensNeedReview: false },
        after: { allergensConfirmedAt: null, allergensNeedReview: true },
      });
    }
  }
}
