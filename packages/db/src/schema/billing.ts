import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { type Currency } from '@radd/shared';

import { createdAt, id, money, tstz } from '../columns.js';
import { user } from './auth.js';
import { currencyEnum, discountScopeEnum, discountTypeEnum, paymentMethodEnum } from './enums.js';
import { restaurants } from './restaurants.js';
import { sessionParticipants, tableSessions } from './sessions.js';
import { organizationId, restaurantId, tenantFk, type TenantParent } from './tenant.js';

export const discounts = pgTable(
  'discounts',
  {
    id: id(),
    organizationId: organizationId(),
    restaurantId: restaurantId(),
    sessionId: uuid('session_id').notNull(),
    scope: discountScopeEnum('scope').notNull(),
    /** The item or participant the discount applies to; null for the whole bill. */
    targetId: uuid('target_id'),
    type: discountTypeEnum('type').notNull(),
    /** Percent in basis points (1000 = 10%) or an amount in minor units. */
    value: integer('value').notNull(),
    reason: text('reason').notNull(),
    appliedByUserId: uuid('applied_by_user_id')
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    voidedAt: tstz('voided_at'),
  },
  (t) => [
    tenantFk('discounts_restaurant_fk', t, t.restaurantId, (): TenantParent => restaurants),
    tenantFk('discounts_session_fk', t, t.sessionId, (): TenantParent => tableSessions),
    index('discounts_session_id_idx').on(t.sessionId),
    check('discounts_value_check', sql`${t.value} > 0`),
    check('discounts_percent_check', sql`${t.type} <> 'percent' or ${t.value} <= 10000`),
  ],
);

export interface PaymentAllocation {
  participantId: string;
  amountMinor: number;
  /** What the person was asked for in all when it was recorded: says when more came since (E9). */
  partMinor?: number;
}

export interface TenderedAmount {
  currency: Currency;
  /** Minor units of `currency`. */
  amount: number;
}

export const payments = pgTable(
  'payments',
  {
    id: id(),
    organizationId: organizationId(),
    restaurantId: restaurantId(),
    sessionId: uuid('session_id').notNull(),
    method: paymentMethodEnum('method').notNull(),
    /** The amount applied to the bill, in the base currency. */
    amountMinor: money('amount_minor').notNull(),
    /** Sums to `amount_minor`. */
    allocations: jsonb('allocations').$type<PaymentAllocation[]>().notNull(),
    tipMinor: money('tip_minor').notNull().default(0),
    tendered: jsonb('tendered').$type<TenderedAmount[]>(),
    changeGiven: jsonb('change_given').$type<TenderedAmount[]>(),
    lbpRateUsed: integer('lbp_rate_used'),
    payerParticipantId: uuid('payer_participant_id'),
    /** Whish or OMT reference; never logged. */
    externalReference: text('external_reference'),
    recordedByUserId: uuid('recorded_by_user_id')
      .notNull()
      .references(() => user.id),
    recordedAt: tstz('recorded_at').notNull(),
    voidedAt: tstz('voided_at'),
    voidedByUserId: uuid('voided_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    voidReason: text('void_reason'),
  },
  (t) => [
    tenantFk('payments_restaurant_fk', t, t.restaurantId, (): TenantParent => restaurants),
    tenantFk('payments_session_fk', t, t.sessionId, (): TenantParent => tableSessions),
    tenantFk('payments_payer_fk', t, t.payerParticipantId, (): TenantParent => sessionParticipants),
    index('payments_session_id_idx').on(t.sessionId),
    index('payments_restaurant_recorded_at_idx').on(t.restaurantId, t.recordedAt),
    index('payments_payer_participant_id_idx').on(t.payerParticipantId),
    check('payments_amount_check', sql`${t.amountMinor} > 0`),
    check('payments_tip_check', sql`${t.tipMinor} >= 0`),
  ],
);

/**
 * "I'll pay for…" (P5-T02.a, ADR-071): who a person at the table means to pay for, and how. A note
 * for staff, never a payment. One live note per payer: a new one withdraws the one before.
 */
export const paymentNotes = pgTable(
  'payment_notes',
  {
    id: id(),
    organizationId: organizationId(),
    restaurantId: restaurantId(),
    sessionId: uuid('session_id').notNull(),
    payerParticipantId: uuid('payer_participant_id').notNull(),
    /** People of the same session, the payer among them when they pay their own part too. */
    forParticipantIds: uuid('for_participant_ids').array().notNull(),
    methodHint: paymentMethodEnum('method_hint'),
    createdAt: createdAt(),
    withdrawnAt: tstz('withdrawn_at'),
  },
  (t) => [
    tenantFk('payment_notes_restaurant_fk', t, t.restaurantId, (): TenantParent => restaurants),
    tenantFk('payment_notes_session_fk', t, t.sessionId, (): TenantParent => tableSessions),
    tenantFk(
      'payment_notes_payer_fk',
      t,
      t.payerParticipantId,
      (): TenantParent => sessionParticipants,
    ),
    index('payment_notes_session_id_idx').on(t.sessionId),
    uniqueIndex('payment_notes_live_payer_uq')
      .on(t.payerParticipantId)
      .where(sql`${t.withdrawnAt} is null`),
    check(
      'payment_notes_for_participant_ids_check',
      sql`cardinality(${t.forParticipantIds}) between 1 and 20`,
    ),
  ],
);

/** Written when a session closes; immutable. */
export const billSnapshots = pgTable(
  'bill_snapshots',
  {
    id: id(),
    organizationId: organizationId(),
    restaurantId: restaurantId(),
    sessionId: uuid('session_id').notNull().unique(),
    /** The full `computeBill()` output, including the per-person breakdown. */
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    currency: currencyEnum('currency').notNull(),
    lbpRate: integer('lbp_rate').notNull(),
    closedAt: tstz('closed_at').notNull(),
  },
  (t) => [
    tenantFk('bill_snapshots_restaurant_fk', t, t.restaurantId, (): TenantParent => restaurants),
    tenantFk('bill_snapshots_session_fk', t, t.sessionId, (): TenantParent => tableSessions),
    // The daily report reads one restaurant's day (ADR-074).
    index('bill_snapshots_restaurant_closed_at_idx').on(t.restaurantId, t.closedAt),
  ],
);
