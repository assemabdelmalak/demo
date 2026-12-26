import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import {
  type FloorCall,
  OPEN_CALL_STATUSES,
  type SessionWaiterCallView,
  type WaiterCallStatus,
  type WaiterCallType,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import { sessionParticipants, tableSessions, waiterCalls } from './schema/sessions.js';
import { diningTables } from './schema/tables.js';
import { LIVE_SESSION_STATUSES } from './session-queries.js';

/**
 * Waiter calls (P4-T11, ADR-065). Every function runs in the caller's tenant transaction; a
 * write runs after the caller locked the session's row, so a phone's call and staff's "On my way"
 * or "Done" never interleave on one table.
 */

export const waiterCallColumns = {
  id: waiterCalls.id,
  restaurantId: waiterCalls.restaurantId,
  sessionId: waiterCalls.sessionId,
  participantId: waiterCalls.participantId,
  type: waiterCalls.type,
  status: waiterCalls.status,
  note: waiterCalls.note,
  acknowledgedAt: waiterCalls.acknowledgedAt,
  resolvedAt: waiterCalls.resolvedAt,
  createdAt: waiterCalls.createdAt,
};

export interface WaiterCallRow {
  id: string;
  restaurantId: string;
  sessionId: string;
  participantId: string | null;
  type: WaiterCallType;
  status: WaiterCallStatus;
  note: string | null;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

export function toWaiterCallView(row: WaiterCallRow): SessionWaiterCallView {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    participantId: row.participantId,
    createdAt: row.createdAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
  };
}

export interface NewWaiterCall {
  organizationId: string;
  restaurantId: string;
  sessionId: string;
  participantId: string | null;
  type: WaiterCallType;
  note: string | null;
}

export async function insertWaiterCall(
  tx: DbExecutor,
  call: NewWaiterCall,
): Promise<WaiterCallRow> {
  const [row] = await tx.insert(waiterCalls).values(call).returning(waiterCallColumns);
  if (!row) throw new Error('waiter call not inserted');
  return row;
}

/**
 * The same caller's call of the same kind that staff have not marked done yet: a second tap
 * while one waits brings it back instead of ringing the floor again. `participantId` null finds
 * the table's own call (made by a phone that is not one of its people).
 */
export async function findOpenCall(
  tx: DbExecutor,
  sessionId: string,
  participantId: string | null,
  type: WaiterCallType,
): Promise<WaiterCallRow | undefined> {
  const [row] = await tx
    .select(waiterCallColumns)
    .from(waiterCalls)
    .where(
      and(
        eq(waiterCalls.sessionId, sessionId),
        participantId === null
          ? isNull(waiterCalls.participantId)
          : eq(waiterCalls.participantId, participantId),
        eq(waiterCalls.type, type),
        inArray(waiterCalls.status, [...OPEN_CALL_STATUSES]),
      ),
    )
    .orderBy(asc(waiterCalls.createdAt), asc(waiterCalls.id))
    .limit(1);
  return row;
}

/** A call of this restaurant, or undefined (another restaurant's, or none). */
export async function findRestaurantCall(
  tx: DbExecutor,
  restaurantId: string,
  callId: string,
): Promise<WaiterCallRow | undefined> {
  const [row] = await tx
    .select(waiterCallColumns)
    .from(waiterCalls)
    .where(and(eq(waiterCalls.id, callId), eq(waiterCalls.restaurantId, restaurantId)));
  return row;
}

/**
 * Staff's "On my way" (`acknowledged`, with who and when) or "Done" (`resolved`, with when). The
 * caller checked the move with `nextCallStatus` under the session's lock.
 */
export async function setWaiterCallStatus(
  tx: DbExecutor,
  callId: string,
  change: { status: 'acknowledged'; byUserId: string } | { status: 'resolved' },
): Promise<WaiterCallRow> {
  const now = new Date();
  const [row] = await tx
    .update(waiterCalls)
    .set(
      change.status === 'acknowledged'
        ? { status: 'acknowledged', acknowledgedAt: now, acknowledgedByUserId: change.byUserId }
        : { status: 'resolved', resolvedAt: now },
    )
    .where(eq(waiterCalls.id, callId))
    .returning(waiterCallColumns);
  if (!row) throw new Error('waiter call not updated');
  return row;
}

/**
 * Marks the table's open "the bill" calls done, whoever made them: the table asked for its bill
 * properly, so nobody has to be told twice (P5-T02.a, ADR-070). With `participantId` only that
 * person's: where each phone orders on its own they asked for themselves. Answers the calls marked.
 */
export async function resolveBillCalls(
  tx: DbExecutor,
  sessionId: string,
  participantId?: string,
): Promise<WaiterCallRow[]> {
  return tx
    .update(waiterCalls)
    .set({ status: 'resolved', resolvedAt: new Date() })
    .where(
      and(
        eq(waiterCalls.sessionId, sessionId),
        eq(waiterCalls.type, 'request_bill'),
        inArray(waiterCalls.status, [...OPEN_CALL_STATUSES]),
        participantId === undefined ? undefined : eq(waiterCalls.participantId, participantId),
      ),
    )
    .returning(waiterCallColumns);
}

/**
 * The floor's calls (`GET /v1/restaurants/{rid}/live`): every call not yet done at a live table,
 * oldest first, with its table and the caller's name.
 */
export async function listFloorCalls(tx: DbExecutor, restaurantId: string): Promise<FloorCall[]> {
  const rows = await tx
    .select({
      call: waiterCallColumns,
      tableId: diningTables.id,
      tableLabel: diningTables.label,
      personName: sessionParticipants.displayName,
    })
    .from(waiterCalls)
    .innerJoin(tableSessions, eq(tableSessions.id, waiterCalls.sessionId))
    .innerJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
    .leftJoin(sessionParticipants, eq(sessionParticipants.id, waiterCalls.participantId))
    .where(
      and(
        eq(waiterCalls.restaurantId, restaurantId),
        inArray(waiterCalls.status, [...OPEN_CALL_STATUSES]),
        inArray(tableSessions.status, [...LIVE_SESSION_STATUSES]),
      ),
    )
    .orderBy(asc(waiterCalls.createdAt), asc(waiterCalls.id));
  return rows.map((row) => ({
    call: toWaiterCallView(row.call),
    sessionId: row.call.sessionId,
    tableId: row.tableId,
    tableLabel: row.tableLabel,
    personName: row.personName,
    note: row.call.note,
  }));
}
