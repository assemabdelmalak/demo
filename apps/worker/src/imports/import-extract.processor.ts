import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';

import {
  type AiOffReason,
  type LlmClient,
  type LlmFailure,
  type MenuPageInput,
  type PageCall,
  type PageReading,
  readMenuPage,
} from '@radd/ai';
import {
  appendOutboxEvent,
  type DbHandle,
  type DbTransaction,
  type ImportPageStart,
  type ImportProgress,
  ImportsRepository,
  type ImportUsage,
  withTenant,
} from '@radd/db';
import {
  csvParts,
  decodeCsv,
  type ImportFailure,
  importOptionsSchema,
  type ImportPageFailure,
  importProgressPayloadSchema,
  parseQueuePayload,
  QUEUES,
} from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { LLM_CLIENT } from '../ai/ai.module';
import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { ReportingWorkerHost } from '../processors/reporting-worker-host';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { importEvent, tellImportFailed } from './import-news';

export type ImportExtractOutcome =
  | { outcome: 'read'; dishes: number; flagged: number }
  | { outcome: 'given_up'; reason: ImportPageFailure }
  | { outcome: 'import_failed'; reason: ImportFailure }
  | { outcome: 'skipped' };

/** Over every file an import may hold: a kept photo has at most 7 MB, a CSV file 5. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;

type StartedPage = Extract<ImportPageStart, { outcome: 'started' }>;

/** What the owner is told when AI may not be used; the exact reason is in the log. */
const OFF: Record<AiOffReason, ImportFailure & ImportPageFailure> = {
  switched_off: 'ai_off',
  organization_off: 'ai_off',
  no_key: 'ai_not_set_up',
  no_price: 'ai_not_set_up',
  limit_reached: 'ai_limit_reached',
  spend_unknown: 'ai_unavailable',
};

/**
 * `import.finalize` is queued inside the transaction that ends the last page, so that no crash can
 * leave the import waiting for ever. This delay lets the transaction commit first; a job that is
 * still too early tries again.
 */
export const FINALIZE_JOB = {
  delay: 500,
  attempts: 5,
  backoff: { type: 'exponential', delay: 1_000 },
} as const;

/** Whether this attempt is the job's last: `attemptsMade` counts the attempts that already failed. */
const isLastAttempt = (job: Job) => job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

/** Tells the queue to try again; it holds no word of the menu. */
class PageNotReadYet extends Error {
  override readonly name = 'PageNotReadYet';
}

function totalOf(calls: readonly PageCall[]): ImportUsage {
  const sum = (pick: (call: PageCall) => number | null | undefined) =>
    calls.reduce((total, call) => total + (pick(call) ?? 0), 0);
  return {
    inputTokens: sum(({ usage }) => usage?.inputTokens),
    outputTokens: sum(({ usage }) => usage?.outputTokens),
    cacheReadTokens: sum(({ usage }) => usage?.cacheReadTokens),
    cacheWriteTokens: sum(({ usage }) => usage?.cacheWriteTokens),
    costMicros: sum(({ costMicros }) => costMicros),
    costUnknown: calls.some(({ costMicros }) => costMicros === null),
  };
}

/**
 * `import.extract` (P6-T02.b, ADR-077): reads one page of a menu import with AI and keeps the
 * result on the page, as a proposal; nothing here writes to a menu. A page that cannot be read
 * leaves the others usable. When AI may not be used the import ends and says why. No transaction is
 * open while a model answers, and what the calls cost is kept whatever became of them.
 *
 * Safe to run twice: a page is finished once, and one whose import ended meanwhile is dropped.
 */
@Processor('import.extract', { concurrency: QUEUES['import.extract'].concurrency })
export class ImportExtractProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(ImportExtractProcessor.name);
  private readonly imports = new ImportsRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
    @InjectQueue('import.finalize') private readonly finalize: Pick<Queue, 'add'>,
  ) {
    super();
  }

  async process(job: Job): Promise<ImportExtractOutcome> {
    const parsed = QUEUES['import.extract'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid import.extract payload');
    const { organizationId, importId, pageId } = parsed.data;
    const page = new PageJob(organizationId, importId, pageId, isLastAttempt(job));
    try {
      return await this.run(page);
    } catch (error) {
      // The last attempt must not leave the import waiting for this page for ever.
      if (page.lastAttempt) await this.giveUp(page, 'internal').catch(() => undefined);
      throw error;
    }
  }

  private async run(page: PageJob): Promise<ImportExtractOutcome> {
    const start = await withTenant(this.handle.db, page.organizationId, async (tx) => {
      const started = await this.imports.startPage(page.importId, page.pageId);
      if (started.outcome === 'started' && started.opened) {
        await this.publishProgress(tx, page, { ...started.opened, ...started });
      }
      return started;
    });
    // Queued just before the API's transaction commits: the queue tries again.
    if (start.outcome === 'missing') throw new PageNotReadYet('the page is not there yet');
    if (start.outcome === 'skipped') return { outcome: 'skipped' };

    const input = await this.load(start);
    if (!input) return this.giveUp(page, 'file_missing');
    const reading = await readMenuPage({
      llm: this.llm,
      config: this.env,
      organizationId: page.organizationId,
      page: input,
      again: start.again,
      currencyHint: importOptionsSchema.parse(start.options).currencyHint,
    });
    await withTenant(this.handle.db, page.organizationId, () =>
      this.imports.addPageUsage(
        page.importId,
        page.pageId,
        totalOf(reading.calls),
        reading.calls.map((call) => ({ ...call })),
      ),
    );
    this.logCalls(page, reading.calls);
    return this.conclude(page, reading);
  }

  private async load(page: StartedPage): Promise<MenuPageInput | null> {
    const bytes = await this.storage.get(page.bucket, page.storageKey, MAX_FILE_BYTES);
    if (!bytes) return null;
    if (page.kind === 'menu_page') return { kind: 'photo', jpeg: bytes };
    // Cut by the same two functions that counted the pages when the file arrived (ADR-076).
    const csv = csvParts(decodeCsv(bytes))?.[page.pageIndex];
    return csv === undefined ? null : { kind: 'table', csv };
  }

  private async conclude(page: PageJob, reading: PageReading): Promise<ImportExtractOutcome> {
    if (reading.outcome === 'off') {
      if (reading.temporary && !page.lastAttempt) throw new PageNotReadYet(reading.reason);
      return this.failImport(page, OFF[reading.reason], reading.reason);
    }
    if (reading.outcome === 'failed') {
      if (reading.temporary && !page.lastAttempt) throw new PageNotReadYet(reading.failure);
      // The key or the bill: every other page would end the same way.
      if (reading.failure === 'account') return this.failImport(page, 'ai_not_set_up', 'account');
      return this.giveUp(
        page,
        reading.temporary ? 'ai_unavailable' : 'unreadable',
        reading.failure,
      );
    }
    const { page: result, model } = reading;
    if (!(await this.finish(page, { result, model }))) return { outcome: 'skipped' };
    const dishes = result.categories.flatMap((category) => category.dishes);
    return {
      outcome: 'read',
      dishes: dishes.length,
      flagged: dishes.filter(({ flags }) => flags.length > 0).length,
    };
  }

  private async giveUp(
    page: PageJob,
    failure: ImportPageFailure,
    detail?: LlmFailure,
  ): Promise<ImportExtractOutcome> {
    const kept = await this.finish(page, { failure, detail });
    return kept ? { outcome: 'given_up', reason: failure } : { outcome: 'skipped' };
  }

  /**
   * Ends the page and tells the console. After the last page the pages are put together, or the
   * import ends when none was read at all and there is no draft from before.
   */
  private finish(page: PageJob, end: Parameters<ImportsRepository['finishPage']>[2]) {
    return withTenant(this.handle.db, page.organizationId, async (tx) => {
      const progress = await this.imports.finishPage(page.importId, page.pageId, end);
      if (!progress) return false;
      await this.publishProgress(tx, page, progress);
      if (progress.pagesDone === progress.pagesTotal) {
        if (progress.pagesRead === 0 && !progress.hasDraft) {
          await this.endImport(tx, page, 'no_page_read');
        } else await this.queueFinalize(page);
      }
      return true;
    });
  }

  private async queueFinalize({ organizationId, importId }: PageJob): Promise<void> {
    const payload = parseQueuePayload('import.finalize', { organizationId, importId });
    await this.finalize.add('import.finalize', payload, FINALIZE_JOB);
  }

  private async failImport(
    page: PageJob,
    reason: ImportFailure & ImportPageFailure,
    detail: string,
  ): Promise<ImportExtractOutcome> {
    const outcome = await withTenant(this.handle.db, page.organizationId, async (tx) => {
      if (await this.endImport(tx, page, reason, detail)) return 'ended';
      // A page of a draft was being read again: the draft stays, with what it had of the page.
      const progress = await this.imports.giveUpPages(page.importId, reason, detail);
      if (!progress) return 'skipped';
      await this.publishProgress(tx, page, progress);
      await this.queueFinalize(page);
      return 'given_up';
    });
    if (outcome === 'skipped') return { outcome };
    if (outcome === 'given_up') return { outcome, reason };
    this.logger.warn({ importId: page.importId, reason, detail }, 'a menu import ended');
    return { outcome: 'import_failed', reason };
  }

  private async endImport(
    tx: DbTransaction,
    page: PageJob,
    reason: ImportFailure,
    detail?: string,
  ): Promise<boolean> {
    const ended = await this.imports.fail(page.importId, reason, detail);
    if (!ended) return false;
    await tellImportFailed(
      tx,
      { organizationId: page.organizationId, importId: page.importId, ...ended },
      reason,
    );
    return true;
  }

  private async publishProgress(
    tx: DbTransaction,
    page: PageJob,
    { restaurantId, stage, pagesDone, pagesTotal }: ImportProgress & { restaurantId: string },
  ): Promise<void> {
    await appendOutboxEvent(tx, {
      ...importEvent(page),
      type: 'import.progress',
      payload: importProgressPayloadSchema.parse({
        importId: page.importId,
        restaurantId,
        stage,
        pagesDone,
        pagesTotal,
      }),
    });
  }

  private logCalls(page: PageJob, calls: readonly PageCall[]): void {
    const { importId, pageId } = page;
    for (const { feature, model, ms, costMicros, failure, reason, requestId } of calls) {
      const line = { importId, pageId, feature, model, ms, costMicros, failure, reason, requestId };
      if (failure) this.logger.warn(line, 'an AI call about a menu page failed');
      else this.logger.log(line, 'an AI call about a menu page');
    }
  }
}

/** One attempt at one page. */
class PageJob {
  constructor(
    readonly organizationId: string,
    readonly importId: string,
    readonly pageId: string,
    readonly lastAttempt: boolean,
  ) {}
}
