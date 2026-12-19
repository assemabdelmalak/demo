import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { type FloorPendingRound, type LiveFloor, type RoundStatus } from '@radd/shared';

import { type DbExecutor } from './client.js';
import { listReadyLines } from './kitchen-queries.js';
import { type RoundRow, toRoundView } from './round-queries.js';
import {
  orderRounds,
  sessionItems,
  sessionItemShares,
  sessionParticipants,
  tableSessions,
  waiterCalls,
} from './schema/sessions.js';
import { diningAreas, diningTables } from './schema/tables.js';
import {
  type ItemShare,
  sessionItemColumns,
  type SessionItemRow,
  toSessionItemView,
} from './session-item-queries.js';
import {
  LIVE_SESSION_STATUSES,
  participantColumns,
  type ParticipantRow,
  toParticipantView,
} from './session-queries.js';
import { listFloorCalls } from './waiter-call-queries.js';

/**
 * The staff's live floor and their decisions on rounds (P4-T09.a, ADR-064, ADR-063). Every
 * function runs in the caller's tenant transaction; the floor's read is several small queries for
 * one restaurant (a few dozen tables, a handful of waiting rounds).
 */

const roundColumns = {
  id: orderRounds.id,
  sessionId: orderRounds.sessionId,
  number: orderRounds.number,
  status: orderRounds.status,
  submittedByParticipantId: orderRounds.submittedByParticipantId,
  submittedAt: orderRounds.submittedAt,
  decidedAt: orderRounds.decidedAt,
  rejectionReason: orderRounds.rejectionReason,
};

/** What is switched off (86) now: a pending line using one of them is flagged for staff. */
export interface SwitchedOff {
  itemIds: readonly string[];
  optionIds: readonly string[];
}

function isSwitchedOff(row: SessionItemRow, off: SwitchedOff): boolean {
  return (
    off.itemIds.includes(row.menuItemId) ||
    row.optionIds.some((optionId) => off.optionIds.includes(optionId))
  );
}

async function sharesOf(tx: DbExecutor, itemIds: string[]): Promise<Map<string, ItemShare[]>> {
  const byItem = new Map<string, ItemShare[]>();
  if (itemIds.length === 0) return byItem;
  const rows = await tx
    .select({
      itemId: sessionItemShares.sessionItemId,
      participantId: sessionItemShares.participantId,
      weight: sessionItemShares.weight,
    })
    .from(sessionItemShares)
    .where(inArray(sessionItemShares.sessionItemId, itemIds))
    .orderBy(asc(sessionItemShares.participantId));
  for (const row of rows) {
    const list = byItem.get(row.itemId) ?? [];
    list.push({ participantId: row.participantId, weight: row.weight });
    byItem.set(row.itemId, list);
  }
  return byItem;
}

/**
 * `GET /v1/restaurants/{rid}/live`: every active table in floor order with its live session's
 * counts, and every round still waiting for staff (oldest first) with its pending lines and the
 * people in it. A pending line whose dish or option is switched off now carries the flag
 * `unavailable` (GROUP_ORDERING §5.4).
 */
export async function readLiveFloor(
  tx: DbExecutor,
  restaurantId: string,
  off: SwitchedOff,
): Promise<LiveFloor> {
  const at = new Date();
  const areas = await tx
    .select({ id: diningAreas.id, name: diningAreas.name })
    .from(diningAreas)
    .where(and(eq(diningAreas.restaurantId, restaurantId), isNull(diningAreas.deletedAt)))
    .orderBy(asc(diningAreas.position), asc(diningAreas.id));
  const tables = await tx
    .select({
      id: diningTables.id,
      label: diningTables.label,
      areaId: diningTables.areaId,
      seats: diningTables.seats,
    })
    .from(diningTables)
    .where(
      and(
        eq(diningTables.restaurantId, restaurantId),
        eq(diningTables.isActive, true),
        isNull(diningTables.deletedAt),
      ),
    )
    .orderBy(asc(diningTables.position), asc(diningTables.label), asc(diningTables.id));
  const sessions = await tx
    .select({
      id: tableSessions.id,
      tableId: tableSessions.tableId,
      status: tableSessions.status,
      version: tableSessions.version,
      orderingMode: tableSessions.orderingModeSnapshot,
      groupOrdering: tableSessions.groupOrderingSnapshot,
      isLocked: tableSessions.isLocked,
      openedAt: tableSessions.openedAt,
      billRequestedAt: tableSessions.billRequestedAt,
    })
    .from(tableSessions)
    .where(
      and(
        eq(tableSessions.restaurantId, restaurantId),
        inArray(tableSessions.status, [...LIVE_SESSION_STATUSES]),
      ),
    );
  const sessionIds = sessions.map((session) => session.id);

  const people =
    sessionIds.length === 0
      ? []
      : await tx
          .select(participantColumns)
          .from(sessionParticipants)
          .where(inArray(sessionParticipants.sessionId, sessionIds))
          .orderBy(asc(sessionParticipants.joinedAt), asc(sessionParticipants.id));
  const callRows =
    sessionIds.length === 0
      ? []
      : await tx
          .select({ sessionId: waiterCalls.sessionId, count: sql<number>`count(*)::int` })
          .from(waiterCalls)
          .where(
            and(
              inArray(waiterCalls.sessionId, sessionIds),
              inArray(waiterCalls.status, ['open', 'acknowledged']),
            ),
          )
          .groupBy(waiterCalls.sessionId);
  const calls = new Map(callRows.map((row) => [row.sessionId, row.count]));
  const rounds: RoundRow[] =
    sessionIds.length === 0
      ? []
      : await tx
          .select(roundColumns)
          .from(orderRounds)
          .where(
            and(
              inArray(orderRounds.sessionId, sessionIds),
              eq(orderRounds.status, 'pending_approval'),
            ),
          )
          .orderBy(asc(orderRounds.submittedAt), asc(orderRounds.id));
  const lines =
    rounds.length === 0
      ? []
      : await tx
          .select(sessionItemColumns)
          .from(sessionItems)
          .where(
            and(
              inArray(
                sessionItems.roundId,
                rounds.map((round) => round.id),
              ),
              eq(sessionItems.status, 'pending_approval'),
            ),
          )
          .orderBy(asc(sessionItems.id));
  const shares = await sharesOf(
    tx,
    lines.map((line) => line.id),
  );

  const peopleBySession = new Map<string, ParticipantRow[]>();
  for (const person of people) {
    const list = peopleBySession.get(person.sessionId) ?? [];
    list.push(person);
    peopleBySession.set(person.sessionId, list);
  }
  const roundsBySession = new Map<string, RoundRow[]>();
  for (const round of rounds) {
    const list = roundsBySession.get(round.sessionId) ?? [];
    list.push(round);
    roundsBySession.set(round.sessionId, list);
  }
  const sessionByTable = new Map(sessions.map((session) => [session.tableId, session]));
  const tableById = new Map(tables.map((table) => [table.id, table]));

  const pendingRounds: FloorPendingRound[] = [];
  for (const round of rounds) {
    const session = sessions.find((candidate) => candidate.id === round.sessionId);
    const table = session ? tableById.get(session.tableId) : undefined;
    if (!session || !table) continue;
    const roundLines = lines.filter((line) => line.roundId === round.id);
    if (roundLines.length === 0) continue;
    const inRound = new Set<string>(roundLines.map((line) => line.participantId));
    if (round.submittedByParticipantId) inRound.add(round.submittedByParticipantId);
    for (const line of roundLines) {
      for (const share of shares.get(line.id) ?? []) inRound.add(share.participantId);
    }
    pendingRounds.push({
      round: toRoundView(round),
      sessionId: session.id,
      sessionVersion: session.version,
      tableId: table.id,
      tableLabel: table.label,
      groupOrdering: session.groupOrdering,
      people: (peopleBySession.get(session.id) ?? [])
        .filter((person) => inRound.has(person.id))
        .map(toParticipantView),
      items: roundLines.map((line) => {
        const view = toSessionItemView(line, shares.get(line.id));
        return isSwitchedOff(line, off)
          ? { ...view, flags: [...view.flags, 'unavailable' as const] }
          : view;
      }),
    });
  }

  return {
    at: at.toISOString(),
    areas: areas.map((area) => ({ id: area.id, name: area.name })),
    tables: tables.map((table) => {
      const session = sessionByTable.get(table.id);
      if (!session) return { ...table, session: null };
      const everyone = peopleBySession.get(session.id) ?? [];
      const waiting = (roundsBySession.get(session.id) ?? []).filter((round) =>
        pendingRounds.some((pending) => pending.round.id === round.id),
      );
      return {
        ...table,
        session: {
          id: session.id,
          status: session.status,
          version: session.version,
          orderingMode: session.orderingMode,
          groupOrdering: session.groupOrdering,
          isLocked: session.isLocked,
          openedAt: session.openedAt.toISOString(),
          billRequestedAt: session.billRequestedAt?.toISOString() ?? null,
          participantCount: everyone.filter((person) => person.status === 'active').length,
          waitingCount: everyone.filter((person) => person.status === 'pending_approval').length,
          pendingRoundCount: waiting.length,
          oldestPendingAt: waiting[0]?.submittedAt.toISOString() ?? null,
          openCallCount: calls.get(session.id) ?? 0,
        },
      };
    }),
    pendingRounds,
    readyLines: await listReadyLines(tx, restaurantId),
    calls: await listFloorCalls(tx, restaurantId),
  };
}

/** A round of this restaurant; `forUpdate` locks it until the transaction ends. */
export async function findRestaurantRound(
  tx: DbExecutor,
  restaurantId: string,
  roundId: string,
): Promise<RoundRow | undefined> {
  const [row] = await tx
    .select(roundColumns)
    .from(orderRounds)
    .where(and(eq(orderRounds.id, roundId), eq(orderRounds.restaurantId, restaurantId)));
  return row;
}

/** A line of this restaurant, any status. */
export async function findRestaurantLine(
  tx: DbExecutor,
  restaurantId: string,
  itemId: string,
): Promise<SessionItemRow | undefined> {
  const [row] = await tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(and(eq(sessionItems.id, itemId), eq(sessionItems.restaurantId, restaurantId)));
  return row;
}

/** The round's lines still waiting for staff, oldest first. */
export async function listPendingRoundLines(
  tx: DbExecutor,
  roundId: string,
): Promise<SessionItemRow[]> {
  return tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(and(eq(sessionItems.roundId, roundId), eq(sessionItems.status, 'pending_approval')))
    .orderBy(asc(sessionItems.id));
}

/** Accepts lines (to the kitchen) or turns them down with their own reason (E7). */
export async function decideLines(
  tx: DbExecutor,
  decisions: readonly { itemId: string; accept: boolean; reason: string | null }[],
): Promise<void> {
  const accepted = decisions.filter((decision) => decision.accept).map((d) => d.itemId);
  if (accepted.length > 0) {
    await tx
      .update(sessionItems)
      .set({
        status: 'accepted',
        rejectionReason: null,
        statusChangedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(and(inArray(sessionItems.id, accepted), eq(sessionItems.status, 'pending_approval')));
  }
  for (const decision of decisions) {
    if (decision.accept) continue;
    await tx
      .update(sessionItems)
      .set({
        status: 'rejected',
        rejectionReason: decision.reason,
        statusChangedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(sessionItems.id, decision.itemId), eq(sessionItems.status, 'pending_approval')),
      );
  }
}

export interface RoundDecisionValues {
  status: Extract<RoundStatus, 'accepted' | 'partially_accepted' | 'rejected'>;
  decidedByUserId: string;
  rejectionReason: string | null;
  kitchenNote: string | null;
}

/** Writes the round's decision; only a round still waiting changes. */
export async function markRoundDecided(
  tx: DbExecutor,
  roundId: string,
  values: RoundDecisionValues,
): Promise<RoundRow | undefined> {
  const [row] = await tx
    .update(orderRounds)
    .set({ ...values, decidedAt: sql`now()` })
    .where(and(eq(orderRounds.id, roundId), eq(orderRounds.status, 'pending_approval')))
    .returning(roundColumns);
  return row;
}

/** A pending line's new quantity and total (prices per portion stay as they were sent). */
export async function setPendingLineQuantity(
  tx: DbExecutor,
  itemId: string,
  quantity: number,
  lineTotalMinor: number,
): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    .set({ quantity, lineTotalMinor, updatedAt: sql`now()` })
    .where(and(eq(sessionItems.id, itemId), eq(sessionItems.status, 'pending_approval')))
    .returning(sessionItemColumns);
  if (!row) throw new Error('pending line to change not found');
  return row;
}

/** Takes a pending line off the order: kept as `removed` for the record, out of every view. */
export async function removePendingLine(tx: DbExecutor, itemId: string): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    .set({ status: 'removed', statusChangedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(sessionItems.id, itemId), eq(sessionItems.status, 'pending_approval')))
    .returning(sessionItemColumns);
  if (!row) throw new Error('pending line to remove not found');
  return row;
}
