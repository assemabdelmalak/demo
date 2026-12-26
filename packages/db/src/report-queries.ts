import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';

import {
  type BillDocument,
  billDocumentSchema,
  type Currency,
  type ReportPayment,
  type ReportVoidedLine,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import { billSnapshots, payments } from './schema/billing.js';
import { restaurants } from './schema/restaurants.js';
import { sessionItems } from './schema/sessions.js';

/**
 * What the daily report reads (P5-T05.a, ADR-074): the bills kept when tables closed, and those
 * tables' payments and voided lines. A closed table takes no more changes, so the reads agree with
 * each other without a lock. Every function runs in the caller's tenant transaction.
 */

/** The restaurant's clock and the currency it charges in now. */
export async function readReportSettings(
  tx: DbExecutor,
  restaurantId: string,
): Promise<{ timezone: string; currency: Currency }> {
  const [row] = await tx
    .select({ timezone: restaurants.timezone, currency: restaurants.baseCurrency })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  if (!row) throw new Error('the restaurant is missing');
  return row;
}

/** The bills of the tables a restaurant closed from `from` until just before `to`, in order. */
export async function listClosedBills(
  tx: DbExecutor,
  restaurantId: string,
  { from, to }: { from: Date; to: Date },
): Promise<BillDocument[]> {
  const rows = await tx
    .select({ data: billSnapshots.data })
    .from(billSnapshots)
    .where(
      and(
        eq(billSnapshots.restaurantId, restaurantId),
        gte(billSnapshots.closedAt, from),
        lt(billSnapshots.closedAt, to),
      ),
    )
    .orderBy(asc(billSnapshots.closedAt), asc(billSnapshots.id));
  return rows.map(({ data }) => billDocumentSchema.parse(data));
}

export interface ReportPaymentRow extends ReportPayment {
  id: string;
}

/** Every payment of these tables, voided ones too, oldest first. No reference is read. */
export async function listPaymentsOfSessions(
  tx: DbExecutor,
  sessionIds: string[],
): Promise<ReportPaymentRow[]> {
  if (sessionIds.length === 0) return [];
  return tx
    .select({
      id: payments.id,
      sessionId: payments.sessionId,
      method: payments.method,
      amountMinor: payments.amountMinor,
      tipMinor: payments.tipMinor,
      tendered: payments.tendered,
      changeGiven: payments.changeGiven,
      lbpRateUsed: payments.lbpRateUsed,
      recordedAt: payments.recordedAt,
      voidedAt: payments.voidedAt,
    })
    .from(payments)
    .where(inArray(payments.sessionId, sessionIds))
    .orderBy(asc(payments.recordedAt), asc(payments.id));
}

/** The lines staff voided at these tables. */
export async function listVoidedLines(
  tx: DbExecutor,
  sessionIds: string[],
): Promise<ReportVoidedLine[]> {
  if (sessionIds.length === 0) return [];
  return tx
    .select({
      sessionId: sessionItems.sessionId,
      quantity: sessionItems.quantity,
      lineTotalMinor: sessionItems.lineTotalMinor,
    })
    .from(sessionItems)
    .where(and(inArray(sessionItems.sessionId, sessionIds), eq(sessionItems.status, 'voided')));
}
