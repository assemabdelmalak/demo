import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

import { type LlmClient, suggestAllergens, translateTexts } from '@radd/ai';
import {
  appendOutboxEvent,
  type DbHandle,
  type DbTransaction,
  GlossaryRepository,
  type ImportDraftRow,
  ImportsRepository,
  MenuItemsRepository,
  RestaurantsRepository,
  withTenant,
} from '@radd/db';
import {
  type DishToCheck,
  draftDishes,
  draftDishesToCheck,
  type DraftTextPlace,
  draftTexts,
  type GlossaryTerm,
  type ImportDraft,
  importDraftSchema,
  importedPageSchema,
  type ImportFailure,
  importLocales,
  importOptionsSchema,
  importReadyPayloadSchema,
  isImportAiStage,
  menuLookup,
  mergePages,
  type QueuePayload,
  QUEUES,
  type TextToTranslate,
  withSuggestions,
  withTranslations,
} from '@radd/shared';

import { logAiCalls, totalOf, runFailure } from '../ai/ai-calls';
import { LLM_CLIENT } from '../ai/ai.module';
import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { ReportingWorkerHost } from '../processors/reporting-worker-host';
import { auditImport, importEvent, tellImportFailed, tellImportProgress } from './import-news';

export type ImportFinalizeOutcome =
  | { outcome: 'ready'; version: number; dishes: number; flagged: number }
  | { outcome: 'import_failed'; reason: ImportFailure }
  | { outcome: 'skipped' };

type ImportOf = QueuePayload<'import.finalize'>;

/** Tells the queue to try again. */
class PagesNotDone extends Error {
  override readonly name = 'PagesNotDone';
}

/** Tells the queue to try again: the draft is kept, and what is missing is asked for once more. */
class AiNotDone extends Error {
  override readonly name = 'AiNotDone';
}

/** The draft put together and kept, and what it needs before it opens. */
interface KeptDraft {
  draft: ImportDraft;
  version: number;
  texts: TextToTranslate<DraftTextPlace>[];
  glossary: GlossaryTerm[];
  /** Dishes to suggest allergens for. */
  dishes: DishToCheck[];
}

/**
 * `import.finalize` (P6-T02.c, ADR-078; P6-T04.a, ADR-079; P6-T05, ADR-080): puts the pages that were
 * read into the import's draft, has the missing language filled in and allergens suggested, both at
 * the same time, and opens it for review. The pages are put together by code only, in one transaction
 * that holds the import; no transaction is open while a model answers, and the import is `processing`
 * all that time, so nobody can change the draft meanwhile. It opens whatever becomes of the AI's part:
 * without it the owner types the missing names and starts from no suggestion. Safe to run twice: a
 * reading that is in the draft changes nothing, only empty languages are filled, and only dishes that
 * were not looked at are asked about. Nothing here writes to a menu.
 */
@Processor('import.finalize', { concurrency: QUEUES['import.finalize'].concurrency })
export class ImportFinalizeProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(ImportFinalizeProcessor.name);
  private readonly imports = new ImportsRepository();
  private readonly restaurants = new RestaurantsRepository();
  private readonly items = new MenuItemsRepository();
  private readonly glossary = new GlossaryRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {
    super();
  }

  async process(job: Job): Promise<ImportFinalizeOutcome> {
    const parsed = QUEUES['import.finalize'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid import.finalize payload');
    const at = parsed.data;
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    try {
      const merged = await withTenant(this.handle.db, at.organizationId, (tx) =>
        this.merge(tx, at),
      );
      return 'outcome' in merged ? merged : await this.complete(at, merged, lastAttempt);
    } catch (error) {
      if (!lastAttempt) throw error;
      // A page is being read after all: its own end queues another job.
      if (error instanceof PagesNotDone) return { outcome: 'skipped' };
      // The import must not stay as it is for ever.
      await withTenant(this.handle.db, at.organizationId, (tx) => this.giveUp(tx, at)).catch(
        () => undefined,
      );
      throw error;
    }
  }

  /** The import locked, while it is still the worker's; `undefined` when it is over or open. */
  private async lock(at: ImportOf): Promise<ImportDraftRow | undefined> {
    const job = await this.imports.lockForMerge(at.importId);
    return job?.status === 'processing' && !job.filesDeletedAt ? job : undefined;
  }

  private async merge(tx: DbTransaction, at: ImportOf): Promise<ImportFinalizeOutcome | KeptDraft> {
    const job = await this.lock(at);
    if (!job) return { outcome: 'skipped' };
    const readings = await this.imports.readings(at.importId);
    if (readings.some(({ status }) => status === 'queued' || status === 'processing')) {
      throw new PagesNotDone('pages are still being read');
    }
    const restaurant = await this.restaurants.findDetail(job.restaurantId);
    if (!restaurant) return this.fail(tx, at, 'internal');

    const before = job.draft === null ? null : importDraftSchema.parse(job.draft);
    const draft = mergePages(
      before,
      readings.flatMap(({ id, status, attempt, result }) =>
        status === 'done' ? [{ id, attempt, page: importedPageSchema.parse(result) }] : [],
      ),
      {
        restaurant: {
          currency: restaurant.baseCurrency,
          defaultLocale: restaurant.defaultLocale,
        },
        pageOrder: readings.map(({ id }) => id),
        onMenu: menuLookup(await this.items.names(job.restaurantId)),
      },
    );
    if (!before && draftDishes(draft).length === 0) return this.fail(tx, at, 'no_dishes');

    const texts = draftTexts(
      draft,
      importLocales(importOptionsSchema.parse(job.options), restaurant.defaultLocale),
      { asked: at.translateAll === true },
    );
    const dishes = draftDishesToCheck(draft);
    if (texts.length === 0 && dishes.length === 0) {
      return this.open(tx, at, job, {
        ...draft,
        translationFailure: null,
        suggestionFailure: null,
      });
    }
    const stage = texts.length > 0 ? 'translating' : 'suggesting';
    const progress = await this.imports.keepDraft(at.importId, draft, stage);
    await tellImportProgress(tx, at, progress);
    return {
      draft,
      version: job.version,
      texts,
      glossary: await this.glossary.list(job.restaurantId),
      dishes,
    };
  }

  /** What AI adds to the draft before it opens. */
  private async complete(
    at: ImportOf,
    { draft, version, texts, glossary, dishes }: KeptDraft,
    lastAttempt: boolean,
  ): Promise<ImportFinalizeOutcome> {
    const asker = { llm: this.llm, config: this.env, organizationId: at.organizationId };
    const [translation, allergens] = await Promise.all([
      translateTexts({ ...asker, texts, glossary }),
      suggestAllergens({ ...asker, dishes }),
    ]);
    const calls = [...translation.calls, ...allergens.calls];
    logAiCalls(this.logger, { importId: at.importId }, calls);
    const failures = [translation.failure, allergens.failure];
    const again = !lastAttempt && failures.some((failure) => failure?.temporary === true);
    const outcome = await withTenant(this.handle.db, at.organizationId, async (tx) => {
      // It was paid for, also when the import is over by now.
      await this.imports.addUsage(
        at.importId,
        totalOf(calls),
        calls.map((call) => ({ ...call })),
      );
      const job = await this.lock(at);
      // A second job for the same import was faster.
      if (job?.version !== version || !isImportAiStage(job.stage)) {
        return { outcome: 'skipped' } as const;
      }
      const next: ImportDraft = {
        ...withSuggestions(withTranslations(draft, translation.translated), allergens.answered),
        translationFailure: translation.failure && runFailure(translation.failure),
        suggestionFailure: allergens.failure && runFailure(allergens.failure),
      };
      if (again) {
        await this.imports.keepDraft(at.importId, next, job.stage);
        return null;
      }
      const { asked, found } = translation;
      return this.open(tx, at, job, next, {
        ...(asked > 0 ? { translation: { asked, found, failure: next.translationFailure } } : {}),
        suggestions: {
          asked: dishes.length,
          answered: allergens.answered.size,
          failure: next.suggestionFailure,
        },
      });
    });
    if (outcome === null) throw new AiNotDone('the AI service did not answer');
    return outcome;
  }

  /** Keeps the draft and tells the console that there is something to review. */
  private async open(
    tx: DbTransaction,
    at: ImportOf,
    { restaurantId, version }: ImportDraftRow,
    draft: ImportDraft,
    byAi: Record<string, unknown> = {},
  ): Promise<ImportFinalizeOutcome> {
    const next = version + 1;
    await this.imports.saveDraft(at.importId, draft, next);
    await appendOutboxEvent(tx, {
      ...importEvent(at),
      type: 'import.ready',
      payload: importReadyPayloadSchema.parse({
        importId: at.importId,
        restaurantId,
        version: next,
      }),
    });
    const dishes = draftDishes(draft);
    const flagged = dishes.filter(({ flags }) => flags.length > 0).length;
    const counts = { version: next, dishes: dishes.length, flagged };
    const details = { ...counts, ...byAi };
    await auditImport(tx, { ...at, restaurantId }, 'import.ready', details);
    this.logger.log({ importId: at.importId, ...details }, 'a menu import has a draft');
    return { outcome: 'ready', ...counts };
  }

  private async fail(
    tx: DbTransaction,
    at: ImportOf,
    reason: ImportFailure,
  ): Promise<ImportFinalizeOutcome> {
    const ended = await this.imports.fail(at.importId, reason);
    if (!ended) return { outcome: 'skipped' };
    await tellImportFailed(tx, { ...at, ...ended }, reason);
    return { outcome: 'import_failed', reason };
  }

  /** After a fault of ours: the draft of before is open again, or the import ends. */
  private async giveUp(tx: DbTransaction, at: ImportOf): Promise<void> {
    const job = await this.imports.lockForMerge(at.importId);
    if (job?.status !== 'processing') return;
    const before = importDraftSchema.safeParse(job.draft);
    if (before.success) {
      const { data } = before;
      const unchecked = isImportAiStage(job.stage) && draftDishesToCheck(data).length > 0;
      await this.open(tx, at, job, {
        ...data,
        ...(job.stage === 'translating' ? { translationFailure: 'internal' } : {}),
        ...(unchecked ? { suggestionFailure: 'internal' } : {}),
      });
    } else await this.fail(tx, at, 'internal');
  }
}
