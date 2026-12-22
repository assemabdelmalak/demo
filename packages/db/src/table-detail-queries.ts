import { and, asc, eq, isNull, notExists, sql } from 'drizzle-orm';

import { type Locale, type StaffTableDetail } from '@radd/shared';

import { type DbExecutor } from './client.js';
import { restaurants } from './schema/restaurants.js';
import { sessionItems, tableSessions } from './schema/sessions.js';
import { diningTables } from './schema/tables.js';
import {
  lineColumns,
  type NewDraftLine,
  sessionItemColumns,
  type SessionItemRow,
} from './session-item-queries.js';
import {
  listSessionParticipants,
  type SessionRow,
  toParticipantView,
  toSessionView,
} from './session-queries.js';
import { readSessionStateRest } from './session-state-queries.js';

/**
 * A table's detail for staff (P4-T09.b, ADR-064; GROUP_ORDERING §5, §6, E14, E16). Every function
 * runs in the caller's tenant transaction; a change runs after the caller locked the session's row.
 */

export interface TableRef {
  id: string;
  label: string;
}

/** Active tables of the restaurant with no live session, in floor order: where a table can move. */
export async function listFreeTables(tx: DbExecutor, restaurantId: string): Promise<TableRef[]> {
  return tx
    .select({ id: diningTables.id, label: diningTables.label })
    .from(diningTables)
    .where(
      and(
        eq(diningTables.restaurantId, restaurantId),
        eq(diningTables.isActive, true),
        isNull(diningTables.deletedAt),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(tableSessions)
            .where(
              and(
                eq(tableSessions.tableId, diningTables.id),
                sql`${tableSessions.status} in ('open', 'bill_requested')`,
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(diningTables.position), asc(diningTables.label), asc(diningTables.id));
}

/** A table of this restaurant, if it exists and is not deleted. */
export async function findRestaurantTable(
  tx: DbExecutor,
  restaurantId: string,
  tableId: string,
): Promise<(TableRef & { isActive: boolean }) | undefined> {
  const [row] = await tx
    .select({ id: diningTables.id, label: diningTables.label, isActive: diningTables.isActive })
    .from(diningTables)
    .where(
      and(
        eq(diningTables.id, tableId),
        eq(diningTables.restaurantId, restaurantId),
        isNull(diningTables.deletedAt),
      ),
    );
  return row;
}

/**
 * `GET /v1/restaurants/{rid}/sessions/{sid}`: the session as staff see it, read at the version of
 * the row the caller holds. Everyone who is or was at the table is in it, except people turned
 * away or removed who own no line (what someone ordered stays visible with them).
 */
export async function readStaffTableDetail(
  tx: DbExecutor,
  session: SessionRow,
): Promise<StaffTableDetail> {
  const at = new Date();
  const [table] = await tx
    .select({ id: diningTables.id, label: diningTables.label })
    .from(diningTables)
    .where(eq(diningTables.id, session.tableId));
  if (!table) throw new Error("the session's table is missing");
  const [extra] = await tx
    .select({ billRequestedAt: tableSessions.billRequestedAt })
    .from(tableSessions)
    .where(eq(tableSessions.id, session.id));
  const rest = await readSessionStateRest(tx, session.id);
  const owners = new Set(rest.items.map((item) => item.participantId));
  for (const item of rest.items) for (const share of item.shares) owners.add(share.participantId);
  const participants = (await listSessionParticipants(tx, session.id))
    .filter((row) => row.status !== 'removed' || owners.has(row.id))
    .map(toParticipantView);
  return {
    at: at.toISOString(),
    table,
    session: {
      ...toSessionView(session),
      splitMode: rest.splitMode,
      lbpRateSnapshot: rest.lbpRateSnapshot,
      billRequestedAt: extra?.billRequestedAt?.toISOString() ?? null,
    },
    participants,
    items: rest.items,
    rounds: rest.rounds,
    freeTables: await listFreeTables(tx, session.restaurantId),
  };
}

/** A line staff added for someone, accepted at once in its own round (P4-T09.b). */
export async function insertStaffLine(
  tx: DbExecutor,
  line: NewDraftLine & { roundId: string; addedByUserId: string },
): Promise<SessionItemRow | undefined> {
  const [row] = await tx
    .insert(sessionItems)
    .values({
      organizationId: line.organizationId,
      restaurantId: line.restaurantId,
      sessionId: line.sessionId,
      participantId: line.participantId,
      menuItemId: line.menuItemId,
      clientMutationId: line.clientMutationId,
      roundId: line.roundId,
      addedByUserId: line.addedByUserId,
      status: 'accepted',
      statusChangedAt: sql`now()`,
      ...lineColumns(line),
    })
    .onConflictDoNothing({
      target: [sessionItems.participantId, sessionItems.clientMutationId],
      where: sql`${sessionItems.clientMutationId} is not null`,
    })
    .returning(sessionItemColumns);
  return row;
}

/** Voids a line with staff's reason (GROUP_ORDERING §3.2): it stays on the record, off the bill. */
export async function voidLine(
  tx: DbExecutor,
  itemId: string,
  reason: string,
  userId: string,
): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    .set({
      status: 'voided',
      voidedReason: reason,
      voidedByUserId: userId,
      statusChangedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(eq(sessionItems.id, itemId))
    .returning(sessionItemColumns);
  if (!row) throw new Error('line to void not found');
  return row;
}

/** Moves the session to another table (E14) and bumps its version, in one statement. */
export async function moveSessionToTable(
  tx: DbExecutor,
  sessionId: string,
  tableId: string,
): Promise<void> {
  await tx
    .update(tableSessions)
    .set({ tableId, version: sql`${tableSessions.version} + 1`, updatedAt: sql`now()` })
    .where(eq(tableSessions.id, sessionId));
}

/** The language a guest without a phone gets: the restaurant's default (ParticipantView). */
export async function findRestaurantDefaultLocale(
  tx: DbExecutor,
  restaurantId: string,
): Promise<Locale> {
  const [row] = await tx
    .select({ locale: restaurants.defaultLocale })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  return row?.locale ?? 'en';
}
