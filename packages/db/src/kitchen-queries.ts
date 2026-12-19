import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import {
  type FloorReadyLine,
  KITCHEN_STATUSES,
  type KitchenBoard,
  type KitchenStatus,
  type KitchenTicket,
  type SessionItemStatus,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import { kitchenStations } from './schema/menu.js';
import {
  orderRounds,
  sessionItems,
  sessionParticipants,
  tableSessions,
} from './schema/sessions.js';
import { diningTables } from './schema/tables.js';
import {
  sessionItemColumns,
  type SessionItemRow,
  toSessionItemView,
} from './session-item-queries.js';
import { LIVE_SESSION_STATUSES } from './session-queries.js';

/**
 * The kitchen display (P4-T10, ADR-064). Every function runs in the caller's tenant transaction;
 * a write runs after the caller locked the session's row, so a tap, the floor's "served" and a
 * void never interleave on one table.
 */

/** When the kitchen got the order: staff's yes, or the send itself where nobody approves. */
// Qualified by hand: columns inside a `sql` template render without their table.
const acceptedAt = sql<string>`coalesce("order_rounds"."decided_at", "order_rounds"."submitted_at")`;

/**
 * `GET /v1/restaurants/{rid}/kitchen`: every dish accepted, preparing or ready at a live table,
 * by order in the time it was accepted, with the restaurant's stations for the filter. With a
 * station, only that station's dishes (orders with none of them left out).
 */
export async function readKitchenBoard(
  tx: DbExecutor,
  restaurantId: string,
  stationId?: string,
): Promise<KitchenBoard> {
  const at = new Date();
  const stations = await tx
    .select({ id: kitchenStations.id, name: kitchenStations.name })
    .from(kitchenStations)
    .where(eq(kitchenStations.restaurantId, restaurantId))
    .orderBy(asc(kitchenStations.position), asc(kitchenStations.id));
  const rows = await tx
    .select({
      line: sessionItemColumns,
      statusChangedAt: sessionItems.statusChangedAt,
      kitchenStationId: sessionItems.kitchenStationId,
      roundId: orderRounds.id,
      roundNumber: orderRounds.number,
      acceptedAt,
      kitchenNote: orderRounds.kitchenNote,
      tableId: diningTables.id,
      tableLabel: diningTables.label,
      personName: sessionParticipants.displayName,
      personColor: sessionParticipants.color,
    })
    .from(sessionItems)
    .innerJoin(orderRounds, eq(orderRounds.id, sessionItems.roundId))
    .innerJoin(tableSessions, eq(tableSessions.id, sessionItems.sessionId))
    .innerJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
    .innerJoin(sessionParticipants, eq(sessionParticipants.id, sessionItems.participantId))
    .where(
      and(
        eq(sessionItems.restaurantId, restaurantId),
        inArray(sessionItems.status, [...KITCHEN_STATUSES]),
        inArray(tableSessions.status, [...LIVE_SESSION_STATUSES]),
        ...(stationId ? [eq(sessionItems.kitchenStationId, stationId)] : []),
      ),
    )
    .orderBy(asc(acceptedAt), asc(orderRounds.id), asc(sessionItems.id));

  const tickets: KitchenTicket[] = [];
  for (const row of rows) {
    let ticket = tickets.at(-1);
    if (ticket?.roundId !== row.roundId) {
      ticket = {
        roundId: row.roundId,
        roundNumber: row.roundNumber,
        sessionId: row.line.sessionId,
        tableId: row.tableId,
        tableLabel: row.tableLabel,
        acceptedAt: new Date(row.acceptedAt).toISOString(),
        kitchenNote: row.kitchenNote,
        lines: [],
      };
      tickets.push(ticket);
    }
    const { line } = row;
    ticket.lines.push({
      id: line.id,
      participantId: line.participantId,
      name: line.name,
      variantName: line.variantName,
      quantity: line.quantity,
      optionsSnapshot: line.optionsSnapshot,
      removedIngredients: line.removedIngredients,
      note: line.note,
      status: line.status as KitchenStatus,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      personName: row.personName,
      personColor: row.personColor,
      kitchenStationId: row.kitchenStationId,
    });
  }
  return {
    at: at.toISOString(),
    stations: stations.map((station) => ({ id: station.id, name: station.name })),
    tickets,
  };
}

/**
 * Dishes ready in the kitchen at the restaurant's live tables, oldest ready first, for the floor
 * (P4-T10): staff take them to the table and mark them served.
 */
export async function listReadyLines(
  tx: DbExecutor,
  restaurantId: string,
): Promise<FloorReadyLine[]> {
  const rows = await tx
    .select({
      line: sessionItemColumns,
      readyAt: sessionItems.statusChangedAt,
      updatedAt: sessionItems.updatedAt,
      roundNumber: orderRounds.number,
      tableId: diningTables.id,
      tableLabel: diningTables.label,
      personName: sessionParticipants.displayName,
    })
    .from(sessionItems)
    .innerJoin(orderRounds, eq(orderRounds.id, sessionItems.roundId))
    .innerJoin(tableSessions, eq(tableSessions.id, sessionItems.sessionId))
    .innerJoin(diningTables, eq(diningTables.id, tableSessions.tableId))
    .innerJoin(sessionParticipants, eq(sessionParticipants.id, sessionItems.participantId))
    .where(
      and(
        eq(sessionItems.restaurantId, restaurantId),
        eq(sessionItems.status, 'ready'),
        inArray(tableSessions.status, [...LIVE_SESSION_STATUSES]),
      ),
    )
    .orderBy(asc(sessionItems.statusChangedAt), asc(sessionItems.id));
  // A shared dish lists its sharers on the floor's table detail; here one name is enough, so the
  // shares are not read.
  return rows.map((row) => ({
    item: toSessionItemView(row.line),
    sessionId: row.line.sessionId,
    tableId: row.tableId,
    tableLabel: row.tableLabel,
    roundNumber: row.roundNumber,
    personName: row.personName,
    readyAt: (row.readyAt ?? row.updatedAt).toISOString(),
  }));
}

/** The order's dishes the kitchen still has to make (accepted or preparing), one station's or all. */
export async function listRoundLinesToMake(
  tx: DbExecutor,
  roundId: string,
  stationId?: string | null,
): Promise<SessionItemRow[]> {
  return tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(
      and(
        eq(sessionItems.roundId, roundId),
        inArray(sessionItems.status, ['accepted', 'preparing']),
        ...(stationId ? [eq(sessionItems.kitchenStationId, stationId)] : []),
      ),
    )
    .orderBy(asc(sessionItems.id));
}

/**
 * Moves dishes to `to`, each only from one of the statuses in `from` (a dish another screen moved
 * meanwhile stays as it is). Returns the dishes it moved.
 */
export async function setLinesStatus(
  tx: DbExecutor,
  itemIds: readonly string[],
  from: readonly SessionItemStatus[],
  to: SessionItemStatus,
): Promise<SessionItemRow[]> {
  if (itemIds.length === 0) return [];
  return tx
    .update(sessionItems)
    .set({ status: to, statusChangedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(inArray(sessionItems.id, [...itemIds]), inArray(sessionItems.status, [...from])))
    .returning(sessionItemColumns);
}
