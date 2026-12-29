import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import {
  type AssetKind,
  type AssetStatus,
  type ImportDraft,
  type ImportedPage,
  type ImportAiStage,
  type ImportFailure,
  IMPORT_KEEP_DAYS,
  type ImportOptions,
  type ImportPageFailure,
  type ImportPageStatus,
  type ImportStage,
  type ImportStatus,
  OPEN_IMPORT_STATUSES,
} from '@radd/shared';

import { type DbExecutor } from '../client.js';
import { importJobPages, importJobs } from '../schema/ai.js';
import { usageCounters } from '../schema/platform.js';
import { assets, restaurants } from '../schema/restaurants.js';
import { BaseTenantRepository } from '../tenant.js';

/** The kinds of file that exist for imports only, never shown to a diner (ADR-076). */
export const MENU_FILE_KINDS = [
  'menu_page',
  'pdf',
  'spreadsheet',
] as const satisfies readonly AssetKind[];

export interface MenuFileRow {
  id: string;
  kind: AssetKind;
  mime: string;
  status: AssetStatus;
  pageCount: number | null;
}

export interface ImportJobRow {
  id: string;
  restaurantId: string;
  status: ImportStatus;
  options: Record<string, unknown>;
  progress: Record<string, unknown>;
  error: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
  deleteFilesAt: Date;
  filesDeletedAt: Date | null;
}

export interface ImportPageRow {
  id: string;
  pageIndex: number;
  status: ImportPageStatus;
  error: Record<string, unknown> | null;
  assetId: string;
  kind: AssetKind;
  filename: string | null;
  width: number | null;
  height: number | null;
  bucket: string;
  storageKey: string;
}

/** Tokens and cost of AI calls added up; the cost is a floor while `costUnknown`. */
export interface ImportUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Millionths of a dollar. */
  costMicros: number;
  /** A call may have been billed without anyone hearing how much. */
  costUnknown: boolean;
}

/** One AI call about a page, for `import_job_pages.usage.calls`: no word of the menu in it. */
export type ImportCallRecord = Record<string, unknown> & { model: string };

export interface ImportProgress {
  stage: ImportStage;
  pagesDone: number;
  pagesTotal: number;
}

export type ImportPageStart =
  /** No such page yet: the API may not have committed. */
  | { outcome: 'missing' }
  /** The page is done, or its import is over. */
  | { outcome: 'skipped' }
  | {
      outcome: 'started';
      restaurantId: string;
      options: Record<string, unknown>;
      kind: AssetKind;
      pageIndex: number;
      bucket: string;
      storageKey: string;
      /** The owner was not content with an earlier reading. */
      again: boolean;
      /** Set when this page is the import's first. */
      opened: ImportProgress | null;
    };

/** What became of a page's reading, and what was read. */
export interface ImportReadingRow {
  id: string;
  status: ImportPageStatus;
  /** Goes up with every attempt to read the page, so it names the reading. */
  attempt: number;
  /** As stored: check it with `importedPageSchema`. A failed page can have an earlier one. */
  result: unknown;
}

export interface ImportDraftRow {
  restaurantId: string;
  status: ImportStatus;
  /** What the owner asked for when the import was started: check it with `importOptionsSchema`. */
  options: Record<string, unknown>;
  /** What it is busy with while it is `processing`. */
  stage: ImportStage | null;
  /** As stored: check it with `importDraftSchema`. Null until the pages are put together. */
  draft: unknown;
  version: number;
  filesDeletedAt: Date | null;
}

/** What is needed to delete a file from storage. */
export interface StoredFileRow {
  id: string;
  organizationId: string;
  bucket: string;
  storageKey: string;
}

const jobColumns = {
  id: importJobs.id,
  restaurantId: importJobs.restaurantId,
  status: importJobs.status,
  options: importJobs.options,
  progress: importJobs.progress,
  error: importJobs.error,
  createdAt: importJobs.createdAt,
  updatedAt: importJobs.updatedAt,
  deleteFilesAt: importJobs.deleteFilesAt,
  filesDeletedAt: importJobs.filesDeletedAt,
};

const storedColumns = {
  id: assets.id,
  organizationId: assets.organizationId,
  bucket: assets.bucket,
  storageKey: assets.storageKey,
};

const NO_USAGE: ImportUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costMicros: 0,
  costUnknown: false,
};

/** `stored` is what an earlier call of `addPageUsage` wrote, or `{}`. */
function addUsage(stored: Record<string, unknown>, more: ImportUsage): ImportUsage {
  const before = { ...NO_USAGE, ...stored };
  return {
    inputTokens: before.inputTokens + more.inputTokens,
    outputTokens: before.outputTokens + more.outputTokens,
    cacheReadTokens: before.cacheReadTokens + more.cacheReadTokens,
    cacheWriteTokens: before.cacheWriteTokens + more.cacheWriteTokens,
    costMicros: before.costMicros + more.costMicros,
    costUnknown: before.costUnknown || more.costUnknown,
  };
}

const keptUntil = sql`now() + make_interval(days => ${IMPORT_KEEP_DAYS})`;

/**
 * Menu imports of the current tenant (P6-T02, ADR-076). Every query also names the organisation;
 * RLS is the backstop.
 */
export class ImportsRepository extends BaseTenantRepository {
  /** Imports of one restaurant start one after another. False when it does not exist. */
  async lockRestaurant(restaurantId: string): Promise<boolean> {
    const rows = await this.tx
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(
        and(
          eq(restaurants.organizationId, this.organizationId),
          eq(restaurants.id, restaurantId),
          isNull(restaurants.deletedAt),
        ),
      )
      .for('update');
    return rows.length > 0;
  }

  /** The restaurant's import that is not over yet, if there is one. */
  async findOpenId(restaurantId: string): Promise<string | undefined> {
    const [row] = await this.tx
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(
        and(
          eq(importJobs.organizationId, this.organizationId),
          eq(importJobs.restaurantId, restaurantId),
          inArray(importJobs.status, [...OPEN_IMPORT_STATUSES]),
        ),
      )
      .limit(1);
    return row?.id;
  }

  /**
   * The menu files among `assetIds`, locked, so that no other import takes them and the cleanup
   * does not delete them meanwhile. Files of another kind and deleted ones are left out.
   */
  async lockMenuFiles(assetIds: readonly string[]): Promise<MenuFileRow[]> {
    const rows = await this.tx
      .select({
        id: assets.id,
        kind: assets.kind,
        mime: assets.mime,
        status: assets.status,
        pageCount: assets.pageCount,
      })
      .from(assets)
      .where(
        and(
          inArray(assets.id, [...assetIds]),
          eq(assets.organizationId, this.organizationId),
          inArray(assets.kind, [...MENU_FILE_KINDS]),
          isNull(assets.deletedAt),
        ),
      )
      // Always in the same order, so that two requests cannot wait for each other.
      .orderBy(asc(assets.id))
      .for('update');
    return rows.map((row) => ({ ...row, status: row.status as AssetStatus }));
  }

  /** Which of the files an import already has. Call `lockMenuFiles` first. */
  async usedFileIds(assetIds: readonly string[]): Promise<Set<string>> {
    const rows = await this.tx
      .selectDistinct({ assetId: importJobPages.assetId })
      .from(importJobPages)
      .where(
        and(
          eq(importJobPages.organizationId, this.organizationId),
          inArray(importJobPages.assetId, [...assetIds]),
        ),
      );
    return new Set(rows.map((row) => row.assetId));
  }

  /**
   * Counts `pages` for the organisation and says how many it had started in the last 24 hours
   * before, pages read again included. The counter's row is changed first, so imports of two restaurants that start at the
   * same moment take turns and each sees the other's pages. Roll back when that is too many.
   */
  async countPages(pages: number): Promise<number> {
    await this.tx
      .insert(usageCounters)
      .values({
        organizationId: this.organizationId,
        period: sql`to_char(now() at time zone 'utc', 'YYYY-MM')`,
        importPages: pages,
      })
      .onConflictDoUpdate({
        target: [usageCounters.organizationId, usageCounters.period],
        set: { importPages: sql`${usageCounters.importPages} + ${pages}` },
      });
    return this.pagesOfTheDay();
  }

  /** Pages the organisation had read in the last 24 hours, cancelled imports included. */
  async pagesOfTheDay(): Promise<number> {
    const day = sql`now() - interval '24 hours'`;
    const [row] = await this.tx
      .select({
        // A page touched in the last day counts with all its retries: too many rather than too few.
        pages: sql<number>`(count(*) filter (where ${gt(importJobs.createdAt, day)})
          + coalesce(sum(${importJobPages.retries}) filter (where ${gt(importJobPages.updatedAt, day)}), 0))::int`,
      })
      .from(importJobPages)
      .innerJoin(importJobs, eq(importJobs.id, importJobPages.importJobId))
      .where(
        and(
          eq(importJobPages.organizationId, this.organizationId),
          eq(importJobs.organizationId, this.organizationId),
        ),
      );
    return row?.pages ?? 0;
  }

  /** The import and its pages, in the order given. Call `lockRestaurant` first. */
  async create(input: {
    restaurantId: string;
    files: readonly { id: string; pageCount: number }[];
    options: ImportOptions;
    createdByUserId: string;
  }): Promise<{ id: string; pageIds: string[] }> {
    const scope = { organizationId: this.organizationId, restaurantId: input.restaurantId };
    const pagesTotal = input.files.reduce((sum, file) => sum + file.pageCount, 0);
    const [job] = await this.tx
      .insert(importJobs)
      .values({
        ...scope,
        sourceAssetIds: input.files.map((file) => file.id),
        options: input.options,
        progress: { pagesTotal, pagesDone: 0 },
        createdByUserId: input.createdByUserId,
        deleteFilesAt: keptUntil,
      })
      .returning({ id: importJobs.id });
    if (!job) throw new Error('import insert returned no row');
    const pages = await this.tx
      .insert(importJobPages)
      .values(
        input.files.flatMap((file) =>
          Array.from({ length: file.pageCount }, (_, pageIndex) => ({
            ...scope,
            importJobId: job.id,
            assetId: file.id,
            pageIndex,
          })),
        ),
      )
      .returning({ id: importJobPages.id });
    return { id: job.id, pageIds: pages.map((page) => page.id) };
  }

  private byId(restaurantId: string, importId: string) {
    return and(
      eq(importJobs.id, importId),
      eq(importJobs.organizationId, this.organizationId),
      eq(importJobs.restaurantId, restaurantId),
    );
  }

  async find(restaurantId: string, importId: string): Promise<ImportJobRow | undefined> {
    const [row] = await this.tx
      .select(jobColumns)
      .from(importJobs)
      .where(this.byId(restaurantId, importId));
    return row;
  }

  /** The restaurant's last import whose files are still there. An open one is always the last. */
  async findNewest(restaurantId: string): Promise<ImportJobRow | undefined> {
    const [row] = await this.tx
      .select(jobColumns)
      .from(importJobs)
      .where(
        and(
          eq(importJobs.organizationId, this.organizationId),
          eq(importJobs.restaurantId, restaurantId),
          isNull(importJobs.filesDeletedAt),
        ),
      )
      .orderBy(desc(importJobs.createdAt), desc(importJobs.id))
      .limit(1);
    return row;
  }

  async findForUpdate(restaurantId: string, importId: string): Promise<ImportJobRow | undefined> {
    const [row] = await this.tx
      .select(jobColumns)
      .from(importJobs)
      .where(this.byId(restaurantId, importId))
      .for('update');
    return row;
  }

  /** The pages in the menu's order: the files as they were named, then a file's own parts. */
  async pages(importId: string): Promise<ImportPageRow[]> {
    const rows = await this.tx
      .select({
        id: importJobPages.id,
        pageIndex: importJobPages.pageIndex,
        status: importJobPages.status,
        error: importJobPages.error,
        assetId: assets.id,
        kind: assets.kind,
        filename: assets.originalFilename,
        width: assets.width,
        height: assets.height,
        bucket: assets.bucket,
        storageKey: assets.storageKey,
      })
      .from(importJobPages)
      .innerJoin(importJobs, eq(importJobs.id, importJobPages.importJobId))
      .innerJoin(assets, eq(assets.id, importJobPages.assetId))
      .where(
        and(
          eq(importJobPages.importJobId, importId),
          eq(importJobPages.organizationId, this.organizationId),
          eq(assets.organizationId, this.organizationId),
        ),
      )
      .orderBy(
        sql`array_position(${importJobs.sourceAssetIds}, ${importJobPages.assetId})`,
        asc(importJobPages.pageIndex),
      );
    return rows.map((row) => ({ ...row, status: row.status as ImportPageStatus }));
  }

  /** Ends the import without a menu. Its files are kept for the usual days from now. */
  async cancel(restaurantId: string, importId: string): Promise<void> {
    await this.tx
      .update(importJobs)
      .set({ status: 'cancelled', deleteFilesAt: keptUntil })
      .where(this.byId(restaurantId, importId));
  }

  /** Its accepted dishes are on the menu. The files stay for the usual days, in case a price is questioned. */
  async markApplied(restaurantId: string, importId: string): Promise<void> {
    await this.tx
      .update(importJobs)
      .set({ status: 'applied', deleteFilesAt: keptUntil })
      .where(this.byId(restaurantId, importId));
  }

  // ── The worker's reading (P6-T02.b, ADR-077) ──────────────────────────────────────────────

  /** The import, locked: its pages finish one after another, so none is counted twice. */
  private async lockJob(importId: string) {
    const [job] = await this.tx
      .select({
        restaurantId: importJobs.restaurantId,
        status: importJobs.status,
        options: importJobs.options,
        usage: importJobs.usage,
        filesDeletedAt: importJobs.filesDeletedAt,
        hasDraft: sql<boolean>`${importJobs.draft} is not null`,
      })
      .from(importJobs)
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)))
      .for('update');
    return job;
  }

  private ownPage(importId: string, pageId: string) {
    return and(
      eq(importJobPages.id, pageId),
      eq(importJobPages.importJobId, importId),
      eq(importJobPages.organizationId, this.organizationId),
    );
  }

  /** Counts the pages again and writes it on the import, which was touched. */
  private async writeProgress(importId: string): Promise<ImportProgress & { pagesRead: number }> {
    const [counted] = await this.tx
      .select({
        pagesTotal: sql<number>`count(*)::int`,
        pagesDone: sql<number>`(count(*) filter (where ${importJobPages.status} in ('done', 'failed')))::int`,
        pagesRead: sql<number>`(count(*) filter (where ${importJobPages.status} = 'done'))::int`,
      })
      .from(importJobPages)
      .where(
        and(
          eq(importJobPages.importJobId, importId),
          eq(importJobPages.organizationId, this.organizationId),
        ),
      );
    const { pagesTotal = 0, pagesDone = 0, pagesRead = 0 } = counted ?? {};
    const stage: ImportStage = pagesDone < pagesTotal ? 'reading' : 'merging';
    const progress = { stage, pagesDone, pagesTotal };
    await this.tx
      .update(importJobs)
      .set({ status: 'processing', progress, deleteFilesAt: keptUntil })
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)));
    return { ...progress, pagesRead };
  }

  /**
   * Takes a page to read. Also one that is `processing` already: the worker that had it died, and
   * its answer was never kept.
   */
  async startPage(importId: string, pageId: string): Promise<ImportPageStart> {
    const job = await this.lockJob(importId);
    const [page] = await this.tx
      .select({
        status: importJobPages.status,
        pageIndex: importJobPages.pageIndex,
        retries: importJobPages.retries,
        kind: assets.kind,
        bucket: assets.bucket,
        storageKey: assets.storageKey,
      })
      .from(importJobPages)
      .innerJoin(assets, eq(assets.id, importJobPages.assetId))
      .where(and(this.ownPage(importId, pageId), eq(assets.organizationId, this.organizationId)));
    if (!job || !page) return { outcome: 'missing' };
    const open = job.status === 'queued' || job.status === 'processing';
    if (!open || job.filesDeletedAt || page.status === 'done' || page.status === 'failed') {
      return { outcome: 'skipped' };
    }
    await this.tx
      .update(importJobPages)
      .set({ status: 'processing', attempts: sql`${importJobPages.attempts} + 1` })
      .where(this.ownPage(importId, pageId));
    const { stage, pagesDone, pagesTotal } = await this.writeProgress(importId);
    const { pageIndex, kind, bucket, storageKey, retries } = page;
    return {
      outcome: 'started',
      restaurantId: job.restaurantId,
      options: job.options,
      kind,
      pageIndex,
      bucket,
      storageKey,
      again: retries > 0,
      opened: job.status === 'queued' ? { stage, pagesDone, pagesTotal } : null,
    };
  }

  /** Adds what a page's AI calls cost, also when nothing came of them or the import is over. */
  async addPageUsage(
    importId: string,
    pageId: string,
    more: ImportUsage,
    calls: readonly ImportCallRecord[],
  ): Promise<void> {
    if (calls.length === 0) return;
    const job = await this.lockJob(importId);
    const [page] = await this.tx
      .select({ usage: importJobPages.usage })
      .from(importJobPages)
      .where(this.ownPage(importId, pageId));
    if (!job || !page) return;
    const earlier = Array.isArray(page.usage.calls) ? (page.usage.calls as unknown[]) : [];
    await this.tx
      .update(importJobPages)
      .set({ usage: { ...addUsage(page.usage, more), calls: [...earlier, ...calls] } })
      .where(this.ownPage(importId, pageId));
    await this.writeUsage(importId, job.usage, more, calls);
  }

  private async writeUsage(
    importId: string,
    before: Record<string, unknown>,
    more: ImportUsage,
    calls: readonly ImportCallRecord[],
  ): Promise<void> {
    const models = Array.isArray(before.models) ? (before.models as string[]) : [];
    await this.tx
      .update(importJobs)
      .set({
        usage: {
          ...addUsage(before, more),
          models: [...new Set([...models, ...calls.map(({ model }) => model)])].sort(),
        },
      })
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)));
  }

  /**
   * Keeps what was read from a page, or why it was given up; what an earlier reading found stays
   * then, since the draft still has it. `undefined` when the import ended
   * meanwhile, or another attempt finished the page: then nothing is kept.
   */
  async finishPage(
    importId: string,
    pageId: string,
    end:
      | { result: ImportedPage; model: string }
      | { failure: ImportPageFailure; detail?: string | undefined },
  ): Promise<
    (ImportProgress & { pagesRead: number; restaurantId: string; hasDraft: boolean }) | undefined
  > {
    const job = await this.lockJob(importId);
    if (job?.status !== 'processing' || job.filesDeletedAt) return undefined;
    const values =
      'result' in end
        ? { status: 'done', result: end.result, model: end.model, error: null }
        : {
            status: 'failed',
            error: { reason: end.failure, ...(end.detail ? { detail: end.detail } : {}) },
          };
    const finished = await this.tx
      .update(importJobPages)
      .set(values)
      .where(and(this.ownPage(importId, pageId), eq(importJobPages.status, 'processing')))
      .returning({ id: importJobPages.id });
    if (finished.length === 0) return undefined;
    const { restaurantId, hasDraft } = job;
    return { ...(await this.writeProgress(importId)), restaurantId, hasDraft };
  }

  /**
   * Ends an import that cannot go on. Pages nobody read go back to `queued`: nothing is wrong with
   * them. `undefined` when it was over already, or has a draft, which is never lost to a page that
   * was being read again (`giveUpPages`).
   */
  async fail(
    importId: string,
    reason: ImportFailure,
    detail?: string,
  ): Promise<{ restaurantId: string } | undefined> {
    const job = await this.lockJob(importId);
    if (!job || job.hasDraft) return undefined;
    if (job.status !== 'queued' && job.status !== 'processing') return undefined;
    await this.tx
      .update(importJobPages)
      .set({ status: 'queued' })
      .where(
        and(
          eq(importJobPages.importJobId, importId),
          eq(importJobPages.organizationId, this.organizationId),
          eq(importJobPages.status, 'processing'),
        ),
      );
    await this.tx
      .update(importJobs)
      .set({
        status: 'failed',
        error: { reason, ...(detail ? { detail } : {}) },
        deleteFilesAt: keptUntil,
      })
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)));
    return { restaurantId: job.restaurantId };
  }

  /**
   * Gives up every page of an import with a draft that is still to be read again. `undefined` when
   * it has no draft or is not being read.
   */
  async giveUpPages(
    importId: string,
    reason: ImportPageFailure,
    detail?: string,
  ): Promise<(ImportProgress & { restaurantId: string }) | undefined> {
    const job = await this.lockJob(importId);
    if (!job?.hasDraft || job.status !== 'processing') return undefined;
    await this.tx
      .update(importJobPages)
      .set({ status: 'failed', error: { reason, ...(detail ? { detail } : {}) } })
      .where(
        and(
          eq(importJobPages.importJobId, importId),
          eq(importJobPages.organizationId, this.organizationId),
          inArray(importJobPages.status, ['queued', 'processing']),
        ),
      );
    return { ...(await this.writeProgress(importId)), restaurantId: job.restaurantId };
  }

  // ── The draft (P6-T02.c, ADR-078) ─────────────────────────────────────────────────────────

  private async draftRow(
    where: ReturnType<typeof and>,
    forUpdate: boolean,
  ): Promise<ImportDraftRow | undefined> {
    const query = this.tx
      .select({
        restaurantId: importJobs.restaurantId,
        status: importJobs.status,
        options: importJobs.options,
        stage: sql<ImportStage | null>`${importJobs.progress}->>'stage'`,
        draft: importJobs.draft,
        version: importJobs.draftVersion,
        filesDeletedAt: importJobs.filesDeletedAt,
      })
      .from(importJobs)
      .where(where);
    const [row] = forUpdate ? await query.for('update') : await query;
    return row;
  }

  /** The draft, for the API. Lock it before a change. */
  findDraft(
    restaurantId: string,
    importId: string,
    { forUpdate = false }: { forUpdate?: boolean } = {},
  ): Promise<ImportDraftRow | undefined> {
    return this.draftRow(this.byId(restaurantId, importId), forUpdate);
  }

  /** The import locked, for the worker to put its pages together. */
  lockForMerge(importId: string): Promise<ImportDraftRow | undefined> {
    return this.draftRow(
      and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)),
      true,
    );
  }

  /** Every page and what was read from it, in the menu's order. */
  async readings(importId: string): Promise<ImportReadingRow[]> {
    const rows = await this.tx
      .select({
        id: importJobPages.id,
        status: importJobPages.status,
        attempt: importJobPages.attempts,
        result: importJobPages.result,
      })
      .from(importJobPages)
      .innerJoin(importJobs, eq(importJobs.id, importJobPages.importJobId))
      .where(
        and(
          eq(importJobPages.importJobId, importId),
          eq(importJobPages.organizationId, this.organizationId),
        ),
      )
      .orderBy(
        sql`array_position(${importJobs.sourceAssetIds}, ${importJobPages.assetId})`,
        asc(importJobPages.pageIndex),
      );
    return rows.map((row) => ({ ...row, status: row.status as ImportPageStatus }));
  }

  /**
   * Keeps the draft as `version`, ready for review; its files stay for another 30 days. Lock the
   * import first.
   */
  async saveDraft(importId: string, draft: ImportDraft, version: number): Promise<void> {
    await this.tx
      .update(importJobs)
      .set({ status: 'needs_review', draft, draftVersion: version, deleteFilesAt: keptUntil })
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)));
  }

  /**
   * Keeps the draft while AI translates it and suggests allergens; it is not open for review yet, so
   * its version stays. Lock the import first.
   */
  async keepDraft(
    importId: string,
    draft: ImportDraft,
    stage: ImportAiStage,
  ): Promise<ImportProgress & { restaurantId: string }> {
    const [kept] = await this.tx
      .update(importJobs)
      .set({
        status: 'processing',
        draft,
        progress: sql`${importJobs.progress} || jsonb_build_object('stage', ${stage}::text)`,
        deleteFilesAt: keptUntil,
      })
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)))
      .returning({
        restaurantId: importJobs.restaurantId,
        pagesDone: sql<number>`(${importJobs.progress}->>'pagesDone')::int`,
        pagesTotal: sql<number>`(${importJobs.progress}->>'pagesTotal')::int`,
      });
    if (!kept) throw new Error('the import is gone');
    return { stage, ...kept };
  }

  /** Adds what the AI calls about the whole import cost, also when it is over by now. */
  async addUsage(
    importId: string,
    more: ImportUsage,
    calls: readonly ImportCallRecord[],
  ): Promise<void> {
    if (calls.length === 0) return;
    const job = await this.lockJob(importId);
    if (job) await this.writeUsage(importId, job.usage, more, calls);
  }

  /**
   * Puts a page that was read, or given up, back in line. Lock the import first. Returns how often
   * the owner asked for it by now.
   */
  async retryPage(importId: string, pageId: string): Promise<number> {
    const [page] = await this.tx
      .update(importJobPages)
      .set({ status: 'queued', error: null, retries: sql`${importJobPages.retries} + 1` })
      .where(
        and(this.ownPage(importId, pageId), inArray(importJobPages.status, ['done', 'failed'])),
      )
      .returning({ retries: importJobPages.retries });
    if (!page) throw new Error('only a page that is not being read can be read again');
    await this.writeProgress(importId);
    return page.retries;
  }

  // ── The worker's cleanup ──────────────────────────────────────────────────────────────────

  /**
   * An import past its date, locked, with its files: `undefined` when it was touched since it was
   * found, or its files are gone already.
   */
  async lockPastKeeping(
    importId: string,
  ): Promise<{ restaurantId: string; status: ImportStatus; files: StoredFileRow[] } | undefined> {
    const [job] = await this.tx
      .select({ restaurantId: importJobs.restaurantId, status: importJobs.status })
      .from(importJobs)
      .where(
        and(
          eq(importJobs.id, importId),
          eq(importJobs.organizationId, this.organizationId),
          isNull(importJobs.filesDeletedAt),
          lt(importJobs.deleteFilesAt, sql`now()`),
        ),
      )
      .for('update');
    if (!job) return undefined;
    const files = await this.tx
      .selectDistinct(storedColumns)
      .from(assets)
      .innerJoin(importJobPages, eq(importJobPages.assetId, assets.id))
      .where(
        and(
          eq(importJobPages.importJobId, importId),
          eq(assets.organizationId, this.organizationId),
        ),
      );
    return { ...job, files };
  }

  /**
   * Forgets what the import read: page results, the draft and its notes. Counts, cost, models and
   * dates stay. An import nobody finished ends as cancelled.
   */
  async markFilesDeleted(importId: string): Promise<void> {
    const own = eq(importJobPages.organizationId, this.organizationId);
    const files = await this.tx
      .update(importJobPages)
      .set({ result: null, error: null })
      .where(and(eq(importJobPages.importJobId, importId), own))
      .returning({ assetId: importJobPages.assetId });
    await this.forgetFiles(files.map((file) => file.assetId));
    await this.tx
      .update(importJobs)
      .set({
        status: sql`case when ${or(
          ...OPEN_IMPORT_STATUSES.map((status) => eq(importJobs.status, status)),
        )} then 'cancelled'::import_status else ${importJobs.status} end`,
        draft: null,
        warnings: [],
        error: null,
        filesDeletedAt: sql`now()`,
      })
      .where(and(eq(importJobs.id, importId), eq(importJobs.organizationId, this.organizationId)));
  }

  /** A menu file no import has, locked; `undefined` when one took it since it was found. */
  async lockUnusedFile(assetId: string): Promise<StoredFileRow | undefined> {
    const [file] = await this.tx
      .select(storedColumns)
      .from(assets)
      .where(
        and(
          eq(assets.id, assetId),
          eq(assets.organizationId, this.organizationId),
          inArray(assets.kind, [...MENU_FILE_KINDS]),
          isNull(assets.deletedAt),
        ),
      )
      .for('update');
    if (!file || (await this.usedFileIds([assetId])).size > 0) return undefined;
    return file;
  }

  /** The files' rows stay for the pages that name them, without the member's file names. */
  async forgetFiles(assetIds: readonly string[]): Promise<void> {
    if (assetIds.length === 0) return;
    await this.tx
      .update(assets)
      .set({ deletedAt: sql`now()`, originalFilename: null })
      .where(
        and(
          inArray(assets.id, [...assetIds]),
          eq(assets.organizationId, this.organizationId),
          inArray(assets.kind, [...MENU_FILE_KINDS]),
        ),
      );
  }
}

/** Imports of any organisation whose files are past their date. Worker only. */
export async function listImportsPastKeeping(
  db: DbExecutor,
  limit: number,
): Promise<{ organizationId: string; importId: string }[]> {
  const { rows } = await db.execute<{ organization_id: string; import_job_id: string }>(
    sql`select organization_id, import_job_id from worker_imports_past_keeping(${limit})`,
  );
  return rows.map((row) => ({ organizationId: row.organization_id, importId: row.import_job_id }));
}

/** Menu files of any organisation uploaded before `before` that no import used. Worker only. */
export async function listUnusedMenuFiles(
  db: DbExecutor,
  before: Date,
  limit: number,
): Promise<{ organizationId: string; assetId: string }[]> {
  const { rows } = await db.execute<{ organization_id: string; asset_id: string }>(
    sql`select organization_id, asset_id from worker_unused_menu_files(${before.toISOString()}::timestamptz, ${limit})`,
  );
  return rows.map((row) => ({ organizationId: row.organization_id, assetId: row.asset_id }));
}
