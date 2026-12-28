import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  currentTenantScope,
  type DbHandle,
  ImportsRepository,
  insertAuditLog,
  listImportsPastKeeping,
  listUnusedMenuFiles,
  withTenant,
} from '@radd/db';
import { UNUSED_MENU_FILE_DAYS } from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { WORKER_DB } from '../db/db.module';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { deleteMenuFile } from './menu-files';

export const MENU_FILES_CLEANUP_OPTIONS = Symbol('MENU_FILES_CLEANUP_OPTIONS');

export interface MenuFilesCleanupOptions {
  /** When it runs, as a cron pattern in UTC: 03:00, when Lebanon's restaurants are closing. */
  pattern: string;
  /** Imports, and files, looked up at a time. */
  batch: number;
}

export const DEFAULT_MENU_FILES_CLEANUP: MenuFilesCleanupOptions = {
  pattern: '0 3 * * *',
  batch: 100,
};

/** Rounds of `batch` in one run, so that a run ends even if something keeps coming back. */
const MAX_ROUNDS = 50;

export interface MenuFilesCleanupResult {
  /** Imports whose pages, draft and files are gone now. */
  imports: number;
  /** Files deleted that no import had used. */
  unusedFiles: number;
  /** Ones that failed; tried again at the next run. */
  failed: number;
}

/**
 * Deletes menu photos and what was read from them at their date (ADR-076): an import's 30 days
 * after it was applied, cancelled or last touched, and a file no import used after 7 days. The
 * candidates come from two functions that name IDs only; each is locked and checked again in its
 * organisation's own transaction, which stays open while storage deletes the objects. A failure
 * rolls the row back, so what may still be in storage is always tried again.
 */
@Injectable()
export class MenuFilesCleaner {
  private readonly logger = new Logger(MenuFilesCleaner.name);
  private readonly imports = new ImportsRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async run(batch: number = DEFAULT_MENU_FILES_CLEANUP.batch): Promise<MenuFilesCleanupResult> {
    const imports = await this.drain(
      batch,
      async () =>
        (await listImportsPastKeeping(this.handle.db, batch)).map(
          ({ organizationId, importId }) => ({ organizationId, id: importId }),
        ),
      (id) => this.deleteImport(id),
    );
    const before = new Date(Date.now() - UNUSED_MENU_FILE_DAYS * 24 * 60 * 60 * 1000);
    const files = await this.drain(
      batch,
      async () =>
        (await listUnusedMenuFiles(this.handle.db, before, batch)).map(
          ({ organizationId, assetId }) => ({ organizationId, id: assetId }),
        ),
      (id) => this.deleteUnusedFile(id),
    );
    const result = {
      imports: imports.deleted,
      unusedFiles: files.deleted,
      failed: imports.failed + files.failed,
    };
    if (result.imports + result.unusedFiles > 0) this.logger.log(result, 'menu files deleted');
    return result;
  }

  /** Works through every candidate; stops when a round leaves nothing new to try. */
  private async drain(
    batch: number,
    list: () => Promise<{ organizationId: string; id: string }[]>,
    remove: (id: string) => Promise<boolean>,
  ): Promise<{ deleted: number; failed: number }> {
    let deleted = 0;
    const failed = new Set<string>();
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const candidates = await list();
      let removed = 0;
      for (const { organizationId, id } of candidates) {
        if (failed.has(id)) continue;
        try {
          if (await withTenant(this.handle.db, organizationId, () => remove(id))) removed += 1;
        } catch (error) {
          failed.add(id);
          this.logger.warn({ err: error, id }, 'could not delete menu files');
        }
      }
      deleted += removed;
      if (candidates.length < batch || removed === 0) break;
    }
    return { deleted, failed: failed.size };
  }

  private async deleteImport(importId: string): Promise<boolean> {
    const found = await this.imports.lockPastKeeping(importId);
    if (!found) return false;
    for (const file of found.files) await deleteMenuFile(this.storage, file);
    await this.imports.markFilesDeleted(importId);
    await this.audit('import.files_delete', 'import_job', importId, found.restaurantId, {
      statusBefore: found.status,
      files: found.files.length,
    });
    return true;
  }

  private async deleteUnusedFile(assetId: string): Promise<boolean> {
    const file = await this.imports.lockUnusedFile(assetId);
    if (!file) return false;
    await deleteMenuFile(this.storage, file);
    await this.imports.forgetFiles([assetId]);
    await this.audit('asset.delete', 'asset', assetId, null, { reason: 'unused_menu_file' });
    return true;
  }

  private async audit(
    action: string,
    entityType: string,
    entityId: string,
    restaurantId: string | null,
    after: Record<string, unknown>,
  ): Promise<void> {
    const scope = currentTenantScope();
    if (!scope) throw new Error(`audit ${action} needs a tenant transaction`);
    await insertAuditLog(scope.tx, {
      organizationId: scope.organizationId,
      restaurantId,
      actorType: 'system',
      actorId: null,
      action,
      entityType,
      entityId,
      before: null,
      after,
      ipHash: null,
      requestId: null,
    });
  }
}
