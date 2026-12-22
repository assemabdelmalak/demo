import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  abandonIdleSession,
  appendOutboxEvent,
  type DbHandle,
  insertAuditLog,
  listIdleSessions,
  withTenant,
} from '@radd/db';
import {
  realtimeRooms,
  SESSION_HOUSEKEEPING_BATCH,
  SESSION_HOUSEKEEPING_EVERY_MINUTES,
  SESSION_IDLE_MINUTES,
  sessionClosedPayloadSchema,
} from '@radd/shared';

import { WORKER_DB } from '../db/db.module';

export const SESSIONS_HOUSEKEEPING_OPTIONS = Symbol('SESSIONS_HOUSEKEEPING_OPTIONS');

export interface SessionsHousekeepingOptions {
  /** How often the scheduler runs (every 5 minutes). */
  everyMs: number;
  /** Sessions let go at most per run. */
  batch: number;
}

export const DEFAULT_SESSIONS_HOUSEKEEPING: SessionsHousekeepingOptions = {
  everyMs: SESSION_HOUSEKEEPING_EVERY_MINUTES * 60_000,
  batch: SESSION_HOUSEKEEPING_BATCH,
};

export interface HousekeepingResult {
  /** Sessions found idle across every organisation. */
  checked: number;
  /** Of those, the ones let go (a change since the scan keeps a table open). */
  abandoned: number;
  /** Ones that failed; tried again at the next run. */
  failed: number;
}

/**
 * `sessions.housekeeping` (P4-T12, ADR-065; GROUP_ORDERING §3.1): lets go every table that sat
 * `SESSION_IDLE_MINUTES` with no change and nothing sent still on the order (`abandoned`), across
 * every organisation. The candidates come from `worker_idle_table_sessions` (IDs only); each one is
 * checked again and ended in its own organisation's transaction, after its row is locked, so a
 * phone that changed something in between keeps its table. Its open calls are cancelled, and the
 * table, staff and the kitchen hear `session.closed` through the outbox. A table with sent dishes
 * never ends by itself: the floor flags it after 4 hours ("Long-open table", worked out from when it
 * opened). `now` is the clock, so tests move it.
 */
@Injectable()
export class SessionsHousekeeper {
  private readonly logger = new Logger(SessionsHousekeeper.name);

  constructor(@Inject(WORKER_DB) private readonly handle: DbHandle) {}

  async run(
    now: Date = new Date(),
    batch: number = SESSION_HOUSEKEEPING_BATCH,
  ): Promise<HousekeepingResult> {
    const idleBefore = new Date(now.getTime() - SESSION_IDLE_MINUTES * 60_000);
    const candidates = await listIdleSessions(this.handle.db, idleBefore, batch);
    let abandoned = 0;
    let failed = 0;
    for (const { organizationId, sessionId } of candidates) {
      try {
        const done = await withTenant(this.handle.db, organizationId, async (tx) => {
          const result = await abandonIdleSession(tx, sessionId, idleBefore);
          if (result.outcome === 'skipped') return false;
          const { session, cancelledCalls } = result;
          const payload = sessionClosedPayloadSchema.parse({
            sessionId: session.id,
            sessionVersion: session.version,
            at: now.toISOString(),
            status: 'abandoned',
            receiptUrls: [],
          });
          await appendOutboxEvent(tx, {
            organizationId,
            aggregateType: 'table_session',
            aggregateId: session.id,
            type: 'session.closed',
            payload,
            rooms: [
              realtimeRooms.session(session.id),
              realtimeRooms.restaurantStaff(session.restaurantId),
              realtimeRooms.restaurantKitchen(session.restaurantId),
            ],
          });
          await insertAuditLog(tx, {
            organizationId,
            restaurantId: session.restaurantId,
            actorType: 'system',
            actorId: null,
            action: 'session.abandon',
            entityType: 'table_session',
            entityId: session.id,
            before: { status: 'open' },
            after: {
              status: session.status,
              idleMinutes: SESSION_IDLE_MINUTES,
              callsCancelled: cancelledCalls.length,
            },
            ipHash: null,
            requestId: null,
          });
          return true;
        });
        if (done) abandoned += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn({ err: error, sessionId }, 'could not let an idle session go');
      }
    }
    if (abandoned > 0) this.logger.log({ abandoned }, 'idle sessions let go');
    return { checked: candidates.length, abandoned, failed };
  }
}
