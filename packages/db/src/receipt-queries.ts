import { eq, inArray } from 'drizzle-orm';

import { type BillDocument, billDocumentSchema } from '@radd/shared';

import { readSessionBill } from './bill-queries.js';
import { type DbExecutor } from './client.js';
import { billSnapshots } from './schema/billing.js';
import { restaurants } from './schema/restaurants.js';
import { sessionItems, sessionParticipants } from './schema/sessions.js';
import { diningTables } from './schema/tables.js';
import { type SessionRow } from './session-queries.js';

/**
 * The bill as receipts read it (P5-T04.a, ADR-073): worked out from the live table, and kept in
 * `bill_snapshots` when it closes. Every function runs in the caller's tenant transaction, after
 * it locked the session's row (`for share` to read, `for update` to close).
 */

/** The bill as it is now, with every name a receipt prints. */
export async function readBillDocument(tx: DbExecutor, session: SessionRow): Promise<BillDocument> {
  const { bill, money, payments } = await readSessionBill(tx, session);
  const [restaurant] = await tx
    .select({ name: restaurants.name, timezone: restaurants.timezone })
    .from(restaurants)
    .where(eq(restaurants.id, session.restaurantId));
  const [table] = await tx
    .select({ label: diningTables.label })
    .from(diningTables)
    .where(eq(diningTables.id, session.tableId));
  if (!restaurant || !table) throw new Error("the session's restaurant or table is missing");

  const names = new Map(
    (
      await tx
        .select({ id: sessionParticipants.id, displayName: sessionParticipants.displayName })
        .from(sessionParticipants)
        .where(eq(sessionParticipants.sessionId, session.id))
    ).map((person) => [person.id, person.displayName]),
  );
  const itemIds = bill.lines.map((line) => line.itemId);
  const dishes =
    itemIds.length === 0
      ? []
      : await tx
          .select({
            itemId: sessionItems.id,
            quantity: sessionItems.quantity,
            name: sessionItems.nameSnapshot,
            variantName: sessionItems.variantNameSnapshot,
            options: sessionItems.optionsSnapshot,
          })
          .from(sessionItems)
          .where(inArray(sessionItems.id, itemIds))
          .orderBy(sessionItems.id);
  return {
    v: 1,
    sessionId: session.id,
    restaurant,
    table,
    groupOrdering: session.groupOrdering,
    openedAt: session.openedAt.toISOString(),
    closedAt: session.closedAt?.toISOString() ?? null,
    lbpRate: money.lbpRate,
    serviceBps: money.serviceBps,
    taxBps: money.taxBps,
    people: bill.people.map(({ participantId }) => ({
      id: participantId,
      displayName: names.get(participantId) ?? '',
    })),
    dishes: dishes.map(({ options, ...dish }) => ({
      ...dish,
      options: options.map((option) => option.name),
    })),
    payments: payments
      .filter((payment) => payment.voidedAt === null)
      .map(({ method, amountMinor }) => ({ method, amountMinor })),
    bill,
  };
}

/**
 * Keeps the bill of a session that just closed. Written once: the table's `session_id` is unique
 * and the API may only add rows and read them (migration `0003`).
 */
export async function insertBillSnapshot(
  tx: DbExecutor,
  organizationId: string,
  session: SessionRow,
  document: BillDocument,
): Promise<void> {
  if (session.closedAt === null) throw new Error('only a closed session has a snapshot');
  await tx.insert(billSnapshots).values({
    organizationId,
    restaurantId: session.restaurantId,
    sessionId: session.id,
    data: { ...document },
    totalMinor: BigInt(document.bill.totalMinor),
    currency: document.bill.currency,
    lbpRate: document.lbpRate,
    closedAt: session.closedAt,
  });
}

/** The bill a closed session kept; undefined for one let go with nothing on it (`abandoned`). */
export async function findBillSnapshot(
  tx: DbExecutor,
  sessionId: string,
): Promise<BillDocument | undefined> {
  const [row] = await tx
    .select({ data: billSnapshots.data })
    .from(billSnapshots)
    .where(eq(billSnapshots.sessionId, sessionId));
  return row && billDocumentSchema.parse(row.data);
}
