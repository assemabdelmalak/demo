import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable } from '@nestjs/common';

import {
  ImportedDishesRepository,
  type ImportDraftRow,
  type ImportJobRow,
  type ImportPageRow,
  ImportsRepository,
  MenuCategoriesRepository,
  type MenuFileRow,
  MenuItemsRepository,
  type RestaurantDetailRow,
  RestaurantsRepository,
} from '@radd/db';
import {
  type ApplyImportInput,
  assertCan,
  CANCELLABLE_IMPORT_STATUSES,
  categoriesToName,
  type CreateImportInput,
  type CurrentImport,
  DomainError,
  type DraftEditResult,
  draftDishes,
  draftTexts,
  editDraft,
  type EditImportDraftInput,
  IMPORT_DAILY_PAGES,
  IMPORT_MAX_PAGES,
  IMPORT_PAGE_LINK_TTL_SECONDS,
  type ImportDraft,
  type ImportDraftChange,
  importDraftSchema,
  type ImportDraftView,
  type ImportedDishes,
  importLocales,
  importOptionsSchema,
  isImportAiStage,
  type ImportPageLink,
  importSchema,
  type ImportView,
  type MemberActor,
  menuLookup,
  type OnMenu,
  OPEN_IMPORT_STATUSES,
  planImport,
  settleDraft,
  type TranslateImportDraftInput,
  withMenuNow,
} from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { assertAiOn, isAiOn } from '../ai/ai-switch';
import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { QueueProducer } from '../queues/queue-producer';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { toDraftView } from './draft-view';

/**
 * Page jobs are queued inside the transaction that makes their pages, so that a queue that is down
 * fails the request. This delay lets the transaction commit first.
 */
const PAGE_JOB_DELAY_MS = 1_000;

/** An AI service that is busy or down needs more than the usual second: 10, 20 and 40 of them. */
const PAGE_JOB_RETRIES = {
  attempts: 4,
  backoff: { type: 'exponential', delay: 10_000 },
} as const;

/** After the transaction that makes the import wait for it has committed. */
const TRANSLATE_JOB = {
  delay: PAGE_JOB_DELAY_MS,
  attempts: 5,
  backoff: { type: 'exponential', delay: 1_000 },
} as const;

const pageJob = (organizationId: string, importId: string, pageId: string) =>
  ['import.extract', { organizationId, importId, pageId }] as const;

const importNotFound = () => new DomainError('NOT_FOUND', { detail: 'Import not found' });
const pageNotFound = () => new DomainError('NOT_FOUND', { detail: 'Page not found' });

function invalidFile(index: number, message: string): DomainError {
  return new DomainError('VALIDATION_FAILED', {
    errors: [{ path: `assetIds.${String(index)}`, message }],
  });
}

/** A photo of a page, or a CSV file: PDFs and Excel files are turned into those before (ADR-076). */
const importable = (file: MenuFileRow) =>
  file.kind === 'menu_page' || (file.kind === 'spreadsheet' && file.mime === 'text/csv');

/** A change that cannot be made, at the place in the request that is wrong. */
function refusal(result: Exclude<DraftEditResult, { ok: true }>): DomainError {
  if ('missing' in result) {
    return new DomainError('VALIDATION_FAILED', {
      errors: [
        {
          path: `change.${result.missing}Id`,
          message: `This ${result.missing} is not in the draft`,
        },
      ],
    });
  }
  return new DomainError('VALIDATION_FAILED', {
    errors: result.issues.map(({ path, message }) => ({
      path: ['change', ...(path[0] === 'checked' ? [] : ['set']), ...path].join('.'),
      message,
    })),
  });
}

/**
 * What the audit log keeps of a change: which dish, which fields, and its prices and decision. Never
 * a word of the menu, which is deleted at the import's date (ADR-076) while the log stays.
 */
function auditedChange(draft: ImportDraft, change: ImportDraftChange): Record<string, unknown> {
  switch (change.kind) {
    case 'dish': {
      const dish = draftDishes(draft).find(({ id }) => id === change.dishId);
      return {
        dishId: change.dishId,
        fields: Object.keys(change.set ?? {}),
        decision: dish?.decision,
        prices: dish?.prices.map(({ minor }) => minor),
      };
    }
    case 'answers':
      return { answers: draft.answers, rate: draft.rate };
    case 'accept_page':
      return {
        pageId: change.pageId,
        accepted: draftDishes(draft).filter(({ decision }) => decision === 'accepted').length,
      };
    case 'category':
      return { categoryId: change.categoryId };
    case 'add_dish':
      return { pageId: change.pageId, prices: change.prices.map(({ minor }) => minor) };
  }
}

export function toImportView(job: ImportJobRow, pages: readonly ImportPageRow[]): ImportView {
  return importSchema.parse({
    id: job.id,
    status: job.status,
    options: job.options,
    progress: job.progress,
    stage: job.status === 'processing' ? (job.progress.stage ?? 'reading') : null,
    failure: job.status === 'failed' ? (job.error?.reason ?? null) : null,
    pages: pages.map((page, index) => ({
      id: page.id,
      number: index + 1,
      status: page.status,
      failure: page.status === 'failed' ? (page.error?.reason ?? null) : null,
      source: page.kind === 'menu_page' ? 'photo' : 'table',
      filename: page.filename,
      width: page.width,
      height: page.height,
    })),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    deleteFilesAt: job.deleteFilesAt.toISOString(),
    filesDeleted: job.filesDeletedAt !== null,
  });
}

/**
 * Imports of a paper menu (P6-T02.a, ADR-076). The API checks the files and the limits, writes the
 * import and queues its pages; it never opens a file and never waits for AI (ADR-075). Every method
 * runs in the request's tenant transaction.
 */
@Injectable()
export class ImportsService {
  constructor(
    private readonly imports: ImportsRepository,
    private readonly restaurants: RestaurantsRepository,
    private readonly items: MenuItemsRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly imported: ImportedDishesRepository,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly queues: QueueProducer,
  ) {}

  private assertAiOn(): Promise<void> {
    return assertAiOn(
      this.env,
      'Reading a menu with AI is switched off; dishes can still be added by hand',
    );
  }

  async create(
    actor: MemberActor,
    restaurantId: string,
    input: CreateImportInput,
  ): Promise<ImportView> {
    assertCan(actor, 'import.run');
    await this.assertAiOn();
    if (!(await this.imports.lockRestaurant(restaurantId))) {
      throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    }
    const openId = await this.imports.findOpenId(restaurantId);
    if (openId) throw new DomainError('IMPORT_IN_PROGRESS', { extensions: { importId: openId } });

    const files = await this.checkedFiles(input.assetIds);
    const pages = files.reduce((sum, file) => sum + file.pageCount, 0);
    if (pages > IMPORT_MAX_PAGES) {
      throw new DomainError('IMPORT_TOO_MANY_PAGES', {
        extensions: { pages, limit: IMPORT_MAX_PAGES },
      });
    }
    await this.takePages(pages);

    const { id, pageIds } = await this.imports.create({
      restaurantId,
      files,
      options: input.options,
      createdByUserId: actor.userId,
    });
    for (const pageId of pageIds) {
      await this.queues.enqueue(...pageJob(actor.organizationId, id, pageId), {
        jobId: `import-page-${pageId}`,
        delay: PAGE_JOB_DELAY_MS,
        ...PAGE_JOB_RETRIES,
      });
    }
    await this.audit.record(
      {
        action: 'import.create',
        entityType: 'import_job',
        entityId: id,
        after: { files: files.length, pages, options: input.options },
      },
      { restaurantId },
    );
    return this.read(actor, restaurantId, id);
  }

  /** Counts pages to read towards the day's limit, or refuses. */
  private async takePages(pages: number): Promise<void> {
    const usedPages = await this.imports.countPages(pages);
    if (usedPages + pages > IMPORT_DAILY_PAGES) {
      throw new DomainError('IMPORT_DAILY_LIMIT', {
        extensions: { usedPages, limit: IMPORT_DAILY_PAGES },
      });
    }
  }

  /** The files in the order named, each ready, a menu file of this organisation and unused. */
  private async checkedFiles(
    assetIds: readonly string[],
  ): Promise<{ id: string; pageCount: number }[]> {
    const found = new Map(
      (await this.imports.lockMenuFiles(assetIds)).map((file) => [file.id, file]),
    );
    const used = await this.imports.usedFileIds(assetIds);
    return assetIds.map((assetId, index) => {
      const file = found.get(assetId);
      // Another organisation's file, a dish's photo and one that never existed answer the same.
      if (!file) throw invalidFile(index, 'File not found');
      if (!importable(file)) throw invalidFile(index, 'Use photos of the menu or a CSV file');
      if (used.has(assetId)) {
        throw invalidFile(index, 'This file is part of another import; upload it again');
      }
      if (file.status !== 'ready' || file.pageCount === null) {
        throw new DomainError('ASSET_NOT_READY', {
          detail:
            file.status === 'failed'
              ? 'One of the files could not be used; upload it again'
              : 'One of the files is still being prepared',
          extensions: { fileStatus: file.status, assetId },
        });
      }
      return { id: file.id, pageCount: file.pageCount };
    });
  }

  async current(actor: MemberActor, restaurantId: string): Promise<CurrentImport> {
    assertCan(actor, 'import.run');
    await this.restaurant(restaurantId);
    const job = await this.imports.findNewest(restaurantId);
    const over = !job || job.status === 'applied' || job.status === 'cancelled';
    return {
      aiOn: await isAiOn(this.env),
      pagesLeft: Math.max(0, IMPORT_DAILY_PAGES - (await this.imports.pagesOfTheDay())),
      import: over ? null : toImportView(job, await this.imports.pages(job.id)),
      applied: job?.status === 'applied' ? await this.importedDishes(restaurantId, job.id) : null,
    };
  }

  async read(actor: MemberActor, restaurantId: string, importId: string): Promise<ImportView> {
    assertCan(actor, 'import.run');
    const job = await this.imports.find(restaurantId, importId);
    if (!job) throw importNotFound();
    return toImportView(job, await this.imports.pages(importId));
  }

  /** Page jobs still waiting find the import cancelled and do nothing. */
  async cancel(actor: MemberActor, restaurantId: string, importId: string): Promise<ImportView> {
    assertCan(actor, 'import.run');
    const job = await this.imports.findForUpdate(restaurantId, importId);
    if (!job) throw importNotFound();
    if (job.status !== 'cancelled') {
      if (!(CANCELLABLE_IMPORT_STATUSES as readonly string[]).includes(job.status)) {
        throw new DomainError('IMPORT_ENDED', { extensions: { importStatus: job.status } });
      }
      await this.imports.cancel(restaurantId, importId);
      await this.audit.record(
        {
          action: 'import.cancel',
          entityType: 'import_job',
          entityId: importId,
          before: { status: job.status },
          after: { status: 'cancelled' },
        },
        { restaurantId },
      );
    }
    return this.read(actor, restaurantId, importId);
  }

  async pageLink(
    actor: MemberActor,
    restaurantId: string,
    importId: string,
    pageId: string,
  ): Promise<ImportPageLink> {
    assertCan(actor, 'import.run');
    const job = await this.imports.find(restaurantId, importId);
    if (!job) throw importNotFound();
    const page = (await this.imports.pages(importId)).find(({ id }) => id === pageId);
    if (!page) throw pageNotFound();
    if (page.kind !== 'menu_page') {
      throw new DomainError('NOT_FOUND', { detail: 'This page has no picture' });
    }
    if (job.filesDeletedAt) {
      throw new DomainError('GONE', { detail: 'The pictures of this import were deleted' });
    }
    const link = await this.storage.presignGet({
      bucket: page.bucket,
      key: page.storageKey,
      expiresInSeconds: IMPORT_PAGE_LINK_TTL_SECONDS,
      contentType: 'image/jpeg',
    });
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  // ── The draft (P6-T02.c, ADR-078) ─────────────────────────────────────────────────────────

  private async restaurant(restaurantId: string): Promise<RestaurantDetailRow> {
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    return restaurant;
  }

  /** The draft as it is kept, with the menu as it is now. */
  private async draftRow(
    restaurantId: string,
    importId: string,
    options: { forUpdate?: boolean } = {},
  ): Promise<ImportDraftRow & { draft: ImportDraft; onMenu: OnMenu }> {
    const row = await this.imports.findDraft(restaurantId, importId, options);
    if (!row) throw importNotFound();
    if (row.filesDeletedAt) {
      throw new DomainError('GONE', { detail: 'The draft of this import was deleted' });
    }
    if (row.draft === null) throw this.notOpen(row.status);
    const draft = importDraftSchema.parse(row.draft);
    // Once it is over, its own dishes are on the menu.
    const open = (OPEN_IMPORT_STATUSES as readonly string[]).includes(row.status);
    const onMenu = open ? menuLookup(await this.items.names(restaurantId)) : () => null;
    return { ...row, draft: withMenuNow(draft, onMenu), onMenu };
  }

  /** Why a draft cannot be changed, or is not there. */
  private notOpen(status: ImportDraftRow['status']): DomainError {
    const reading = status === 'queued' || status === 'processing';
    return new DomainError(reading ? 'IMPORT_NOT_READY' : 'IMPORT_ENDED', {
      extensions: { importStatus: status },
    });
  }

  /** Before the import is applied its draft shows also while a page is read again. */
  async draft(
    actor: MemberActor,
    restaurantId: string,
    importId: string,
  ): Promise<ImportDraftView> {
    assertCan(actor, 'import.run');
    const row = await this.draftRow(restaurantId, importId);
    const { baseCurrency: currency, defaultLocale, lbpRate } = await this.restaurant(restaurantId);
    const draft = settleDraft(row.draft, { currency, defaultLocale });
    const locales = importLocales(importOptionsSchema.parse(row.options), defaultLocale);
    return toDraftView(importId, row, draft, {
      readings: await this.imports.readings(importId),
      lbpPerUsd: lbpRate,
      missingTexts: draftTexts(draft, locales, { asked: true }).length,
    });
  }

  async editDraft(
    actor: MemberActor,
    restaurantId: string,
    importId: string,
    { version, change }: EditImportDraftInput,
  ): Promise<ImportDraftView> {
    assertCan(actor, 'import.run');
    const row = await this.draftRow(restaurantId, importId, { forUpdate: true });
    if (row.status !== 'needs_review') throw this.notOpen(row.status);
    if (row.version !== version) {
      throw new DomainError('DRAFT_OUT_OF_DATE', { extensions: { version: row.version } });
    }
    const restaurant = await this.restaurant(restaurantId);
    const result = editDraft(row.draft, change, {
      restaurant: { currency: restaurant.baseCurrency, defaultLocale: restaurant.defaultLocale },
      rate: {
        lbpPerUsd: restaurant.lbpRate,
        step: restaurant.lbpRoundingStep,
        mode: restaurant.lbpRoundingMode === 'up' ? 'up' : 'nearest',
      },
      onMenu: row.onMenu,
    });
    if (!result.ok) throw refusal(result);
    // A save that changes nothing writes and audits nothing.
    if (!isDeepStrictEqual(result.draft, row.draft)) {
      await this.imports.saveDraft(importId, result.draft, version + 1);
      await this.audit.record(
        {
          action: `import.draft_${change.kind}`,
          entityType: 'import_job',
          entityId: importId,
          before: auditedChange(row.draft, change),
          after: { version: version + 1, ...auditedChange(result.draft, change) },
        },
        { restaurantId },
      );
    }
    return this.draft(actor, restaurantId, importId);
  }

  /**
   * Has AI fill what the draft still misses in the import's languages, also on dishes the owner
   * changed or accepted (ADR-079). The import does it by itself once; this is for when AI was off or
   * at its limit then, and for dishes the owner added. Dishes without allergen suggestions get those in
   * the same go. With nothing to translate it changes nothing.
   */
  async translateDraft(
    actor: MemberActor,
    restaurantId: string,
    importId: string,
    { version }: TranslateImportDraftInput,
  ): Promise<ImportView> {
    assertCan(actor, 'import.run');
    const row = await this.draftRow(restaurantId, importId, { forUpdate: true });
    if (row.status !== 'needs_review') throw this.notOpen(row.status);
    if (row.version !== version) {
      throw new DomainError('DRAFT_OUT_OF_DATE', { extensions: { version: row.version } });
    }
    await this.assertAiOn();
    const { defaultLocale } = await this.restaurant(restaurantId);
    const locales = importLocales(importOptionsSchema.parse(row.options), defaultLocale);
    if (draftTexts(row.draft, locales, { asked: true }).length > 0) {
      await this.imports.keepDraft(importId, row.draft, 'translating');
      await this.queues.enqueue(
        'import.finalize',
        { organizationId: actor.organizationId, importId, translateAll: true },
        { jobId: `import-translate-${importId}-${String(version)}`, ...TRANSLATE_JOB },
      );
      await this.audit.record(
        {
          action: 'import.translate',
          entityType: 'import_job',
          entityId: importId,
          after: { version },
        },
        { restaurantId },
      );
    }
    return this.read(actor, restaurantId, importId);
  }

  /**
   * Has a page read again. What the draft has of it stays until the new reading is there, also
   * when that fails.
   */
  async retryPage(
    actor: MemberActor,
    restaurantId: string,
    importId: string,
    pageId: string,
  ): Promise<ImportView> {
    assertCan(actor, 'import.run');
    const row = await this.draftRow(restaurantId, importId, { forUpdate: true });
    // Several pages can be read again at once, but none while AI adds to the draft.
    const reading = row.status === 'processing' && !isImportAiStage(row.stage);
    if (row.status !== 'needs_review' && !reading) throw this.notOpen(row.status);
    await this.assertAiOn();
    const page = (await this.imports.pages(importId)).find(({ id }) => id === pageId);
    if (!page) throw pageNotFound();
    if (page.status !== 'done' && page.status !== 'failed') throw this.notOpen('processing');
    await this.takePages(1);
    const retries = await this.imports.retryPage(importId, pageId);
    await this.queues.enqueue(...pageJob(actor.organizationId, importId, pageId), {
      // The earlier job's ID is taken.
      jobId: `import-page-${pageId}-${String(retries)}`,
      delay: PAGE_JOB_DELAY_MS,
      ...PAGE_JOB_RETRIES,
    });
    await this.audit.record(
      {
        action: 'import.page_retry',
        entityType: 'import_job',
        entityId: importId,
        after: { pageId, retries },
      },
      { restaurantId },
    );
    return this.read(actor, restaurantId, importId);
  }

  // ── On the menu (P6-T03.c, ADR-078) ───────────────────────────────────────────────────────

  private async importedDishes(restaurantId: string, importId: string): Promise<ImportedDishes> {
    return { importId, ...(await this.imported.counts(restaurantId, importId)) };
  }

  /**
   * Adds the accepted dishes to the menu, all hidden, and ends the import: in this one transaction and
   * once, so asking again, or somebody else asking at the same moment, answers what was added. Nothing
   * on the menu changes, and nothing is published. It needs no AI.
   */
  async apply(
    actor: MemberActor,
    restaurantId: string,
    importId: string,
    { version, dishes }: ApplyImportInput,
  ): Promise<ImportedDishes> {
    assertCan(actor, 'import.run');
    assertCan(actor, 'menu.edit');
    // The import first and then the restaurant: whoever writes the draft locks in that order too.
    const job = await this.imports.findForUpdate(restaurantId, importId);
    if (!job) throw importNotFound();
    if (job.status === 'applied') return this.importedDishes(restaurantId, importId);
    if (!(await this.categories.lockRestaurant(restaurantId))) {
      throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    }
    const row = await this.draftRow(restaurantId, importId);
    if (row.status !== 'needs_review') throw this.notOpen(row.status);
    const { baseCurrency: currency, defaultLocale } = await this.restaurant(restaurantId);
    const draft = settleDraft(row.draft, { currency, defaultLocale });
    const accepted = draftDishes(draft).filter(({ decision }) => decision === 'accepted').length;
    // The menu or the restaurant changed what is accepted: the owner looks at it first.
    if (row.version !== version || accepted !== dishes) {
      throw new DomainError('DRAFT_OUT_OF_DATE', { extensions: { version: row.version } });
    }
    const unnamed = categoriesToName(draft.categories, defaultLocale);
    if (unnamed.length > 0) {
      throw new DomainError('VALIDATION_FAILED', {
        errors: unnamed.map(({ id }) => ({
          path: `categories.${id}.name.${defaultLocale}`,
          message: "This category needs a name in the restaurant's default language",
        })),
      });
    }

    const plan = planImport(draft, await this.categories.list(restaurantId));
    await this.imported.add(restaurantId, importId, plan);
    await this.imports.markApplied(restaurantId, importId);
    const history = { sourceImportJobId: importId };
    await this.audit.recordAll(
      [
        {
          action: 'import.apply',
          entityType: 'import_job',
          entityId: importId,
          before: { status: job.status },
          after: {
            status: 'applied',
            version,
            dishes: plan.dishes.length,
            categories: plan.categories.length,
            optionGroups: plan.optionGroups.length,
            notAdded: draftDishes(draft).length - plan.dishes.length,
          },
        },
        ...plan.categories.map(({ id, ...category }) => ({
          action: 'menu.category.create',
          entityType: 'menu_category',
          entityId: id,
          after: { ...category, ...history },
        })),
        ...plan.optionGroups.map(({ id, ...group }) => ({
          action: 'menu.modifier_group.create',
          entityType: 'modifier_group',
          entityId: id,
          after: { ...group, ...history },
        })),
        ...plan.dishes.map(({ id, ...dish }) => ({
          action: 'menu.item.create',
          entityType: 'menu_item',
          entityId: id,
          after: { ...dish, isVisible: false, ...history },
        })),
      ],
      { restaurantId },
    );
    return this.importedDishes(restaurantId, importId);
  }

  /** Shows the import's dishes that are still hidden. Diners see them at the next publish. */
  async show(actor: MemberActor, restaurantId: string, importId: string): Promise<ImportedDishes> {
    assertCan(actor, 'import.run');
    assertCan(actor, 'menu.edit');
    const job = await this.imports.find(restaurantId, importId);
    if (!job) throw importNotFound();
    if (job.status !== 'applied') throw this.notOpen(job.status);
    const hidden = await this.imported.hiddenIds(restaurantId, importId);
    const shown = await this.items.setFlag(restaurantId, hidden, 'isVisible', true);
    if (shown.length > 0) {
      await this.audit.recordAll(
        [
          {
            action: 'import.show',
            entityType: 'import_job',
            entityId: importId,
            after: { dishes: shown.length },
          },
          ...shown.map((itemId) => ({
            action: 'menu.item.update',
            entityType: 'menu_item',
            entityId: itemId,
            before: { isVisible: false },
            after: { isVisible: true },
          })),
        ],
        { restaurantId },
      );
    }
    return this.importedDishes(restaurantId, importId);
  }
}
