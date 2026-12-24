import { z } from 'zod';

import {
  type Bill,
  BILL_PERSON_STATUSES,
  type BillPerson,
  type BillSecondaryAmount,
} from '../billing/compute-bill.js';
import { LBP_ROUNDING_MODES } from '../dto/restaurants.js';
import { CURRENCIES, PAYMENT_METHODS, SPLIT_MODES } from '../enums.js';
import { type SessionBillSummary, sessionStateSessionSchema } from '../sessions.js';

/**
 * Asking for the bill and reading it (P5-T02.a, ADR-070), and "I'll pay for…" notes (ADR-071).
 * The amounts are `computeBill()`'s, worked out by the API from the database and never from what a
 * phone sent. Dishes' names are not repeated here: a line's `itemId` is the state's (and the staff
 * detail's) item.
 */

/** Bill reads one person may make in a minute (API §8). */
export const BILL_READS_PER_MINUTE = 30;
/** Times one person may ask for the bill in a minute (API §8): staff can reopen it in between. */
export const BILL_REQUESTS_PER_MINUTE = 2;
/** People one note pays for at most: as many as a table holds. */
export const MAX_NOTE_TARGETS = 20;
/** Custom amounts one split names at most: everyone who was ever at the table, with room. */
export const MAX_CUSTOM_AMOUNTS = 100;
/** The largest custom amount: a whole 32-bit integer, like every stored amount. */
const MAX_AMOUNT = 2_147_483_647;

// ── The answer ───────────────────────────────────────────────────────────────────────────────

const minor = z.int();
const secondarySchema = z
  .object({ currency: z.enum(CURRENCIES), minor })
  .nullable() satisfies z.ZodType<BillSecondaryAmount | null>;

/** One billable line, before and after its own discounts. */
export const billLineSchema = z.object({
  itemId: z.uuid(),
  grossMinor: minor,
  discountMinor: minor,
  netMinor: minor,
});

/** One person's card, as `BillPerson` in the engine describes it. */
export const billPersonSchema = z.object({
  participantId: z.uuid(),
  items: z.array(
    z.object({ itemId: z.uuid(), weight: z.int(), totalWeight: z.int(), amountMinor: minor }),
  ),
  itemsMinor: minor,
  discountMinor: minor,
  subtotalMinor: minor,
  serviceMinor: minor,
  taxMinor: minor,
  ownTotalMinor: minor,
  totalMinor: minor,
  secondary: secondarySchema,
  paidMinor: minor,
  dueMinor: minor,
  overpaidMinor: minor,
  status: z.enum(BILL_PERSON_STATUSES),
  coveredByIds: z.array(z.uuid()),
}) satisfies z.ZodType<BillPerson>;

/** The whole table's figures. */
export const billTotalsSchema = z.object({
  itemsMinor: minor,
  discountMinor: minor,
  subtotalMinor: minor,
  serviceMinor: minor,
  taxMinor: minor,
  totalMinor: minor,
  secondary: secondarySchema,
  secondaryRoundingDifferenceMinor: minor.nullable(),
  paidMinor: minor,
  dueMinor: minor,
  overpaidMinor: minor,
});
export type BillTotals = z.infer<typeof billTotalsSchema>;

/** "Rami will pay for Rami and Nour · Whish": a note for staff, never a payment (ADR-071). */
export const paymentNoteSchema = z.object({
  id: z.uuid(),
  payerParticipantId: z.uuid(),
  /** People with a card on the bill; the payer is among them when they pay their own part. */
  forParticipantIds: z.array(z.uuid()),
  methodHint: z.enum(PAYMENT_METHODS).nullable(),
  createdAt: z.iso.datetime(),
});
export type PaymentNote = z.infer<typeof paymentNoteSchema>;

const customAmountSchema = z.object({ participantId: z.uuid(), amountMinor: minor });

/**
 * The bill as the table's phones and staff read it: `GET …/bill`, and every change to it. At a
 * table where each phone orders on its own (ADR-067) a phone gets only its own card and lines:
 * `totals` is null, `notes` is empty and nobody else is named.
 */
export const tableBillSchema = z.object({
  session: sessionStateSessionSchema.extend({
    billRequestedAt: z.iso.datetime().nullable(),
  }),
  money: z.object({
    currency: z.enum(CURRENCIES),
    /** Whether the other currency is shown under each amount. */
    showSecondary: z.boolean(),
    /** LBP per USD used for this bill. */
    lbpRate: z.int().positive(),
    /** The rate was locked when the bill was asked for; else it follows the restaurant's (E19). */
    rateLocked: z.boolean(),
    lbpRoundingStep: z.int(),
    lbpRoundingMode: z.enum(LBP_ROUNDING_MODES),
    serviceBps: z.int(),
    taxBps: z.int(),
    /** Prices already hold the tax: it is shown and never added. */
    taxInclusive: z.boolean(),
  }),
  split: z.object({
    /** What the host or staff chose. */
    chosen: z.enum(SPLIT_MODES),
    /** What is in force: by person while custom amounts do not add up to the bill. */
    inForce: z.enum(SPLIT_MODES),
    /** For an equal split: also people who had nothing. */
    includeEveryone: z.boolean(),
    /** What staff set for each person; null unless the split is custom. */
    customAmounts: z.array(customAmountSchema).nullable(),
    /** What is still to share out of a custom split; null for the others. */
    customLeftMinor: minor.nullable(),
    /** False once a payment counts, and at a table where each phone orders on its own. */
    changeable: z.boolean(),
  }),
  lines: z.array(billLineSchema),
  /** In join order. */
  people: z.array(billPersonSchema),
  totals: billTotalsSchema.nullable(),
  /** In the order they were made; one per payer. */
  notes: z.array(paymentNoteSchema),
});
export type TableBill = z.infer<typeof tableBillSchema>;

// ── Requests ─────────────────────────────────────────────────────────────────────────────────

/**
 * `PUT /v1/public/sessions/{sid}/split-mode`: the host switches between by person and equal.
 * Custom amounts are staff's to set (ADR-070).
 */
export const setSplitModeBodySchema = z.strictObject({
  mode: z.enum(['by_person', 'equal']),
  /** Counts for `equal` only; absent means only people who had something. */
  includeEveryone: z.boolean().optional(),
});
export type SetSplitModeBody = z.input<typeof setSplitModeBodySchema>;

/** `PUT /v1/restaurants/{rid}/sessions/{sid}/split-mode`: staff set any split. */
export const staffSetSplitModeBodySchema = z
  .strictObject({
    mode: z.enum(SPLIT_MODES),
    includeEveryone: z.boolean().optional(),
    /** For `custom`, and only for it: whoever is not named pays nothing. */
    customAmounts: z
      .array(
        z.strictObject({ participantId: z.uuid(), amountMinor: z.int().min(0).max(MAX_AMOUNT) }),
      )
      .min(1)
      .max(MAX_CUSTOM_AMOUNTS)
      .optional(),
  })
  .refine((body) => (body.mode === 'custom') === (body.customAmounts !== undefined), {
    path: ['customAmounts'],
    error: 'Amounts go with a custom split, and only with it',
  })
  .refine(
    ({ customAmounts = [] }) =>
      new Set(customAmounts.map((entry) => entry.participantId)).size === customAmounts.length,
    { path: ['customAmounts'], error: 'Name each person once' },
  );
export type StaffSetSplitModeBody = z.input<typeof staffSetSplitModeBodySchema>;

/** `POST /v1/public/sessions/{sid}/payment-notes`: "I'll pay for…" (ADR-071). */
export const paymentNoteBodySchema = z.strictObject({
  payForParticipantIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_NOTE_TARGETS)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Name each person once' }),
  methodHint: z.enum(PAYMENT_METHODS).nullable().optional(),
});
export type PaymentNoteBody = z.input<typeof paymentNoteBodySchema>;

// ── What of a bill goes to whom ──────────────────────────────────────────────────────────────

const hasSomething = (card: BillPerson): boolean => card.items.length > 0 || card.paidMinor > 0;

/**
 * The totals in the state and in `bill.updated`: the table's, or one person's own card at a table
 * where each phone orders on its own. Null while nothing is on it.
 */
export function billSummaryOf(bill: Bill, onlyParticipantId?: string): SessionBillSummary | null {
  const part =
    onlyParticipantId === undefined
      ? bill.lines.length > 0 || bill.paidMinor > 0
        ? bill
        : undefined
      : bill.people.find((card) => card.participantId === onlyParticipantId && hasSomething(card));
  if (!part) return null;
  const { totalMinor, paidMinor, dueMinor } = part;
  return { totalMinor, paidMinor, dueMinor, currency: bill.currency };
}

/**
 * The lines, cards and totals one reader gets: the whole bill, or only `onlyParticipantId`'s card
 * and lines, naming nobody else (who paid for them included).
 */
export function billFor(
  bill: Bill,
  onlyParticipantId?: string,
): Pick<TableBill, 'lines' | 'people' | 'totals'> {
  if (onlyParticipantId === undefined) {
    const totals: BillTotals = {
      itemsMinor: bill.itemsMinor,
      discountMinor: bill.discountMinor,
      subtotalMinor: bill.subtotalMinor,
      serviceMinor: bill.serviceMinor,
      taxMinor: bill.taxMinor,
      totalMinor: bill.totalMinor,
      secondary: bill.secondary,
      secondaryRoundingDifferenceMinor: bill.secondaryRoundingDifferenceMinor,
      paidMinor: bill.paidMinor,
      dueMinor: bill.dueMinor,
      overpaidMinor: bill.overpaidMinor,
    };
    return { lines: bill.lines, people: bill.people, totals };
  }
  const people = bill.people
    .filter((card) => card.participantId === onlyParticipantId)
    .map((card) => ({ ...card, coveredByIds: [] }));
  const own = new Set(people.flatMap((card) => card.items.map((item) => item.itemId)));
  return { lines: bill.lines.filter((line) => own.has(line.itemId)), people, totals: null };
}

/** The people of `ids` who have no card on the bill, so nobody can pay for them. */
export function withoutBillCard(bill: Pick<Bill, 'people'>, ids: readonly string[]): string[] {
  const cards = new Set(bill.people.map((card) => card.participantId));
  return ids.filter((id) => !cards.has(id));
}
