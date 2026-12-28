import { Inject, Injectable } from '@nestjs/common';

import {
  currentTenantScope,
  type ImportJobRow,
  type ImportPageRow,
  ImportsRepository,
  isFeatureEnabled,
  type MenuFileRow,
} from '@radd/db';
import {
  assertCan,
  CANCELLABLE_IMPORT_STATUSES,
  type CreateImportInput,
  DomainError,
  IMPORT_DAILY_PAGES,
  IMPORT_MAX_PAGES,
  IMPORT_PAGE_LINK_TTL_SECONDS,
  type ImportPageLink,
  importSchema,
  type ImportView,
  type MemberActor,
} from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { QueueProducer } from '../queues/queue-producer';
import { OBJECT_STORAGE } from '../storage/storage.module';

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
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly queues: QueueProducer,
  ) {}

  /**
   * Whether AI is switched off, for everyone or for this organisation. A missing key and the
   * monthly limit are the worker's to know: it alone holds the key (ADR-075).
   */
  private async assertAiOn(): Promise<void> {
    const scope = currentTenantScope();
    if (!scope) throw new Error('imports need a tenant transaction');
    if (!this.env.AI_ENABLED || !(await isFeatureEnabled(scope.tx, 'ai'))) {
      throw new DomainError('AI_DISABLED', {
        detail: 'Reading a menu with AI is switched off; dishes can still be added by hand',
      });
    }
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
    const usedPages = await this.imports.countPages(pages);
    if (usedPages + pages > IMPORT_DAILY_PAGES) {
      throw new DomainError('IMPORT_DAILY_LIMIT', {
        extensions: { usedPages, limit: IMPORT_DAILY_PAGES },
      });
    }

    const { id, pageIds } = await this.imports.create({
      restaurantId,
      files,
      options: input.options,
      createdByUserId: actor.userId,
    });
    for (const pageId of pageIds) {
      await this.queues.enqueue(
        'import.extract',
        { organizationId: actor.organizationId, importId: id, pageId },
        { jobId: `import-page-${pageId}`, delay: PAGE_JOB_DELAY_MS, ...PAGE_JOB_RETRIES },
      );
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
}
