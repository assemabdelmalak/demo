import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import {
  type Bill,
  type BillLineInput,
  computeBill,
  type Currency,
  type LbpRoundingMode,
  type PaymentMethod,
  type PaymentNote,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import { discounts, paymentNotes, payments } from './schema/billing.js';
import { restaurants } from './schema/restaurants.js';
import { sessionItems, sessionItemShares, sessionParticipants } from './schema/sessions.js';
import { type SessionRow } from './session-queries.js';

/**
 * A table's bill, worked out from what the database holds (P5-T02.a, ADR-070), and the "I'll pay
 * for…" notes (ADR-071). Every function runs in the caller's tenant transaction, after it locked
 * the session's row (`for share` to read, `for update` to change), so the bill belongs to one
 * version of the session.
 */

/** How the restaurant charges, now. Only the rate is ever locked for a session (E19). */
export interface BillMoneySettings {
  currency: Currency;
  showSecondary: boolean;
  lbpRate: number;
  lbpRoundingStep: number;
  lbpRoundingMode: LbpRoundingMode;
  serviceBps: number;
  taxBps: number;
  taxInclusive: boolean;
  taxAppliesToService: boolean;
}

export async function readBillMoneySettings(
  tx: DbExecutor,
  restaurantId: string,
): Promise<BillMoneySettings> {
  const [row] = await tx
    .select({
      currency: restaurants.baseCurrency,
      showSecondary: restaurants.showSecondaryCurrency,
      lbpRate: restaurants.lbpRate,
      lbpRoundingStep: restaurants.lbpRoundingStep,
      lbpRoundingMode: restaurants.lbpRoundingMode,
      serviceBps: restaurants.serviceChargeBps,
      taxBps: restaurants.taxRateBps,
      taxInclusive: restaurants.taxInclusive,
      taxAppliesToService: restaurants.taxAppliesToService,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  if (!row) throw new Error("the session's restaurant is missing");
  // A check constraint keeps the column to these two.
  return { ...row, lbpRoundingMode: row.lbpRoundingMode === 'up' ? 'up' : 'nearest' };
}

export interface SessionBill {
  bill: Bill;
  /** With the rate used: the session's locked one, else the restaurant's now (E19). */
  money: BillMoneySettings;
  /** A payment that was not voided: the split can no longer change (ADR-070). */
  hasPayments: boolean;
}

/** Every line of the session, whatever its status, with who shares it. */
async function listBillLines(tx: DbExecutor, sessionId: string): Promise<BillLineInput[]> {
  const lines = await tx
    .select({
      id: sessionItems.id,
      ownerId: sessionItems.participantId,
      lineTotalMinor: sessionItems.lineTotalMinor,
      status: sessionItems.status,
    })
    .from(sessionItems)
    .where(eq(sessionItems.sessionId, sessionId));
  const shares = await tx
    .select({
      itemId: sessionItemShares.sessionItemId,
      participantId: sessionItemShares.participantId,
      weight: sessionItemShares.weight,
    })
    .from(sessionItemShares)
    .innerJoin(sessionItems, eq(sessionItems.id, sessionItemShares.sessionItemId))
    .where(eq(sessionItems.sessionId, sessionId));
  const byLine = new Map<string, { participantId: string; weight: number }[]>();
  for (const { itemId, participantId, weight } of shares) {
    byLine.set(itemId, [...(byLine.get(itemId) ?? []), { participantId, weight }]);
  }
  return lines.map((line) => ({ ...line, shares: byLine.get(line.id) ?? [] }));
}

/**
 * The bill as it is now. `session` is the row the caller holds: its split and locked rate count.
 * The amounts all come from `computeBill()` (ADR-069).
 */
export async function readSessionBill(tx: DbExecutor, session: SessionRow): Promise<SessionBill> {
  const settings = await readBillMoneySettings(tx, session.restaurantId);
  const money = { ...settings, lbpRate: session.lbpRateSnapshot ?? settings.lbpRate };
  const people = await tx
    .select({
      id: sessionParticipants.id,
      joinedAt: sessionParticipants.joinedAt,
      status: sessionParticipants.status,
    })
    .from(sessionParticipants)
    .where(eq(sessionParticipants.sessionId, session.id));
  const items = await listBillLines(tx, session.id);
  const inForce = await tx
    .select({
      scope: discounts.scope,
      targetId: discounts.targetId,
      type: discounts.type,
      value: discounts.value,
    })
    .from(discounts)
    .where(and(eq(discounts.sessionId, session.id), isNull(discounts.voidedAt)));
  const paid = await tx
    .select({
      id: payments.id,
      payerId: payments.payerParticipantId,
      allocations: payments.allocations,
      voidedAt: payments.voidedAt,
    })
    .from(payments)
    .where(eq(payments.sessionId, session.id));

  const bill = computeBill({
    currency: money.currency,
    participants: people.map((row) => ({ ...row, joinedAt: row.joinedAt.toISOString() })),
    items,
    discounts: inForce,
    serviceBps: money.serviceBps,
    taxBps: money.taxBps,
    taxInclusive: money.taxInclusive,
    taxAppliesToService: money.taxAppliesToService,
    secondary: money.showSecondary
      ? { rate: money.lbpRate, step: money.lbpRoundingStep, mode: money.lbpRoundingMode }
      : null,
    splitMode: session.splitMode,
    includeEveryone: session.splitIncludeEveryone,
    customAmounts: session.customSplit,
    payments: paid.map(({ voidedAt, ...payment }) => ({ ...payment, voided: voidedAt !== null })),
  });
  return { bill, money, hasPayments: paid.some((payment) => payment.voidedAt === null) };
}

// ── "I'll pay for…" notes (ADR-071) ──────────────────────────────────────────────────────────

export interface PaymentNoteRow {
  id: string;
  sessionId: string;
  payerParticipantId: string;
  forParticipantIds: string[];
  methodHint: PaymentMethod | null;
  createdAt: Date;
}

const paymentNoteColumns = {
  id: paymentNotes.id,
  sessionId: paymentNotes.sessionId,
  payerParticipantId: paymentNotes.payerParticipantId,
  forParticipantIds: paymentNotes.forParticipantIds,
  methodHint: paymentNotes.methodHint,
  createdAt: paymentNotes.createdAt,
};

export function toPaymentNote(row: PaymentNoteRow): PaymentNote {
  return {
    id: row.id,
    payerParticipantId: row.payerParticipantId,
    forParticipantIds: row.forParticipantIds,
    methodHint: row.methodHint,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The session's notes still standing, in the order they were made. */
export async function listPaymentNotes(
  tx: DbExecutor,
  sessionId: string,
): Promise<PaymentNoteRow[]> {
  return tx
    .select(paymentNoteColumns)
    .from(paymentNotes)
    .where(and(eq(paymentNotes.sessionId, sessionId), isNull(paymentNotes.withdrawnAt)))
    .orderBy(asc(paymentNotes.id));
}

/** Takes back a payer's note; undefined when they had none standing. */
export async function withdrawPaymentNote(
  tx: DbExecutor,
  sessionId: string,
  payerParticipantId: string,
): Promise<PaymentNoteRow | undefined> {
  const [row] = await tx
    .update(paymentNotes)
    .set({ withdrawnAt: sql`now()` })
    .where(
      and(
        eq(paymentNotes.sessionId, sessionId),
        eq(paymentNotes.payerParticipantId, payerParticipantId),
        isNull(paymentNotes.withdrawnAt),
      ),
    )
    .returning(paymentNoteColumns);
  return row;
}

export interface NewPaymentNote {
  organizationId: string;
  restaurantId: string;
  sessionId: string;
  payerParticipantId: string;
  forParticipantIds: string[];
  methodHint: PaymentMethod | null;
}

/** Adds a payer's note; the caller withdrew the one before (one stands per payer). */
export async function insertPaymentNote(
  tx: DbExecutor,
  note: NewPaymentNote,
): Promise<PaymentNoteRow> {
  const [row] = await tx.insert(paymentNotes).values(note).returning(paymentNoteColumns);
  if (!row) throw new Error('payment note insert returned no row');
  return row;
}
