import {
  appendOutboxEvent,
  type DbTransaction,
  type ImportProgress,
  insertAuditLog,
} from '@radd/db';
import {
  type ImportFailure,
  importFailedPayloadSchema,
  importProgressPayloadSchema,
  realtimeRooms,
} from '@radd/shared';

interface ImportOf {
  organizationId: string;
  importId: string;
}

/** Where news of an import goes: the console pages of its organisation's owners and managers. */
export const importEvent = ({ organizationId, importId }: ImportOf) => ({
  organizationId,
  aggregateType: 'import_job',
  aggregateId: importId,
  rooms: [realtimeRooms.organizationImports(organizationId)],
});

/** An audit entry of the worker's own; `after` holds no word of the menu (ADR-076). */
export async function auditImport(
  tx: DbTransaction,
  { organizationId, importId, restaurantId }: ImportOf & { restaurantId: string },
  action: string,
  after: Record<string, unknown>,
): Promise<void> {
  await insertAuditLog(tx, {
    organizationId,
    restaurantId,
    actorType: 'system',
    actorId: null,
    action,
    entityType: 'import_job',
    entityId: importId,
    before: null,
    after,
    ipHash: null,
    requestId: null,
  });
}

/** Tells the console how far an import is. */
export async function tellImportProgress(
  tx: DbTransaction,
  at: ImportOf,
  { restaurantId, stage, pagesDone, pagesTotal }: ImportProgress & { restaurantId: string },
): Promise<void> {
  await appendOutboxEvent(tx, {
    ...importEvent(at),
    type: 'import.progress',
    payload: importProgressPayloadSchema.parse({
      importId: at.importId,
      restaurantId,
      stage,
      pagesDone,
      pagesTotal,
    }),
  });
}

/** Tells the console and the audit log that an import ended without a draft. */
export async function tellImportFailed(
  tx: DbTransaction,
  job: ImportOf & { restaurantId: string },
  reason: ImportFailure,
): Promise<void> {
  const { importId, restaurantId } = job;
  await appendOutboxEvent(tx, {
    ...importEvent(job),
    type: 'import.failed',
    payload: importFailedPayloadSchema.parse({ importId, restaurantId, reason }),
  });
  await auditImport(tx, job, 'import.fail', { status: 'failed', reason });
}
