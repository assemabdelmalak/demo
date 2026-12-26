import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import {
  type DiscountScope,
  type DiscountType,
  type PaymentMethod,
  referenceEnding,
  type StaffDiscount,
  type StaffPayment,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import {
  discounts,
  type PaymentAllocation,
  payments,
  type TenderedAmount,
} from './schema/billing.js';

/**
 * Payments and discounts staff record on a table's bill (P5-T03.a, ADR-072). Every function runs
 * in the caller's tenant transaction, after it locked the session's row. Neither is ever deleted:
 * a payment is voided and a discount taken off, and both stay on the record (SECURITY T8).
 */

export interface PaymentRow {
  id: string;
  restaurantId: string;
  sessionId: string;
  method: PaymentMethod;
  amountMinor: number;
  allocations: PaymentAllocation[];
  tipMinor: number;
  tendered: TenderedAmount[] | null;
  changeGiven: TenderedAmount[] | null;
  lbpRateUsed: number | null;
  payerParticipantId: string | null;
  externalReference: string | null;
  recordedAt: Date;
  voidedAt: Date | null;
  voidReason: string | null;
}

const paymentColumns = {
  id: payments.id,
  restaurantId: payments.restaurantId,
  sessionId: payments.sessionId,
  method: payments.method,
  amountMinor: payments.amountMinor,
  allocations: payments.allocations,
  tipMinor: payments.tipMinor,
  tendered: payments.tendered,
  changeGiven: payments.changeGiven,
  lbpRateUsed: payments.lbpRateUsed,
  payerParticipantId: payments.payerParticipantId,
  externalReference: payments.externalReference,
  recordedAt: payments.recordedAt,
  voidedAt: payments.voidedAt,
  voidReason: payments.voidReason,
};

/** As staff read it: the end of the reference only, and nothing kept for the bill's own use. */
export function toStaffPayment(row: PaymentRow): StaffPayment {
  return {
    id: row.id,
    method: row.method,
    amountMinor: row.amountMinor,
    allocations: row.allocations.map(({ participantId, amountMinor }) => ({
      participantId,
      amountMinor,
    })),
    tipMinor: row.tipMinor,
    payerParticipantId: row.payerParticipantId,
    tendered: row.tendered,
    changeGiven: row.changeGiven,
    lbpRate: row.lbpRateUsed,
    referenceEnding: referenceEnding(row.externalReference),
    recordedAt: row.recordedAt.toISOString(),
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
  };
}

/** Every payment of the session, voided ones too, oldest first. */
export async function listSessionPayments(
  tx: DbExecutor,
  sessionId: string,
): Promise<PaymentRow[]> {
  return tx
    .select(paymentColumns)
    .from(payments)
    .where(eq(payments.sessionId, sessionId))
    .orderBy(asc(payments.recordedAt), asc(payments.id));
}

/** A payment of this restaurant, whatever its session. */
export async function findPayment(
  tx: DbExecutor,
  restaurantId: string,
  paymentId: string,
): Promise<PaymentRow | undefined> {
  const [row] = await tx
    .select(paymentColumns)
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.restaurantId, restaurantId)));
  return row;
}

export type NewPayment = Pick<
  PaymentRow,
  | 'restaurantId'
  | 'sessionId'
  | 'method'
  | 'amountMinor'
  | 'allocations'
  | 'tipMinor'
  | 'tendered'
  | 'changeGiven'
  | 'lbpRateUsed'
  | 'payerParticipantId'
  | 'externalReference'
> & { organizationId: string; recordedByUserId: string };

/**
 * Records a payment, at the clock's time and not the transaction's start, so that payments and
 * people leaving are in the order they took the session's lock.
 */
export async function insertPayment(tx: DbExecutor, payment: NewPayment): Promise<PaymentRow> {
  const [row] = await tx
    .insert(payments)
    .values({ ...payment, recordedAt: sql`clock_timestamp()` })
    .returning(paymentColumns);
  if (!row) throw new Error('payment insert returned no row');
  return row;
}

/** Voids a payment that still counts; undefined when it was voided before. */
export async function voidPayment(
  tx: DbExecutor,
  paymentId: string,
  reason: string,
  userId: string,
): Promise<PaymentRow | undefined> {
  const [row] = await tx
    .update(payments)
    .set({ voidedAt: sql`clock_timestamp()`, voidedByUserId: userId, voidReason: reason })
    .where(and(eq(payments.id, paymentId), isNull(payments.voidedAt)))
    .returning(paymentColumns);
  return row;
}

// ── Discounts ────────────────────────────────────────────────────────────────────────────────

export interface DiscountRow {
  id: string;
  restaurantId: string;
  sessionId: string;
  scope: DiscountScope;
  /** The line or the person; null for the whole bill. */
  targetId: string | null;
  type: DiscountType;
  value: number;
  reason: string;
  createdAt: Date;
  voidedAt: Date | null;
}

const discountColumns = {
  id: discounts.id,
  restaurantId: discounts.restaurantId,
  sessionId: discounts.sessionId,
  scope: discounts.scope,
  targetId: discounts.targetId,
  type: discounts.type,
  value: discounts.value,
  reason: discounts.reason,
  createdAt: discounts.createdAt,
  voidedAt: discounts.voidedAt,
};

export function toStaffDiscount(row: DiscountRow): StaffDiscount {
  return {
    id: row.id,
    scope: row.scope,
    targetId: row.targetId,
    type: row.type,
    value: row.value,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The session's discounts still in force, oldest first. */
export async function listDiscountsInForce(
  tx: DbExecutor,
  sessionId: string,
): Promise<DiscountRow[]> {
  return tx
    .select(discountColumns)
    .from(discounts)
    .where(and(eq(discounts.sessionId, sessionId), isNull(discounts.voidedAt)))
    .orderBy(asc(discounts.id));
}

/** A discount of this restaurant, whatever its session. */
export async function findDiscount(
  tx: DbExecutor,
  restaurantId: string,
  discountId: string,
): Promise<DiscountRow | undefined> {
  const [row] = await tx
    .select(discountColumns)
    .from(discounts)
    .where(and(eq(discounts.id, discountId), eq(discounts.restaurantId, restaurantId)));
  return row;
}

export type NewDiscount = Pick<
  DiscountRow,
  'restaurantId' | 'sessionId' | 'scope' | 'targetId' | 'type' | 'value' | 'reason'
> & { organizationId: string; appliedByUserId: string };

export async function insertDiscount(tx: DbExecutor, discount: NewDiscount): Promise<DiscountRow> {
  const [row] = await tx.insert(discounts).values(discount).returning(discountColumns);
  if (!row) throw new Error('discount insert returned no row');
  return row;
}

/** Takes a discount off; undefined when it was taken off before. */
export async function removeDiscount(
  tx: DbExecutor,
  discountId: string,
): Promise<DiscountRow | undefined> {
  const [row] = await tx
    .update(discounts)
    .set({ voidedAt: sql`now()` })
    .where(and(eq(discounts.id, discountId), isNull(discounts.voidedAt)))
    .returning(discountColumns);
  return row;
}
