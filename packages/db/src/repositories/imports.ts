import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import {
  type AssetKind,
  type AssetStatus,
  IMPORT_KEEP_DAYS,
  type ImportOptions,
  type ImportPageStatus,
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
  createdAt: Date;
  updatedAt: Date;
  deleteFilesAt: Date;
  filesDeletedAt: Date | null;
}

export interface ImportPageRow {
  id: string;
  pageIndex: number;
  status: ImportPageStatus;
  assetId: string;
  kind: AssetKind;
  filename: string | null;
  width: number | null;
  height: number | null;
  bucket: string;
  storageKey: string;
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
   * before. The counter's row is changed first, so imports of two restaurants that start at the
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
    const [row] = await this.tx
      .select({ pages: sql<number>`count(*)::int` })
      .from(importJobPages)
      .innerJoin(importJobs, eq(importJobs.id, importJobPages.importJobId))
      .where(
        and(
          eq(importJobPages.organizationId, this.organizationId),
          eq(importJobs.organizationId, this.organizationId),
          gt(importJobs.createdAt, sql`now() - interval '24 hours'`),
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
