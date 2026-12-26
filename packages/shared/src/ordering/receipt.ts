import { z } from 'zod';

import {
  type Bill,
  BILL_PERSON_STATUSES,
  type BillPerson,
  type BillSecondaryAmount,
} from '../billing/compute-bill.js';
import { localizedTextViewSchema } from '../dto/restaurants.js';
import { CURRENCIES, PAYMENT_METHODS, SPLIT_MODES } from '../enums.js';
import { type Locale, LOCALES } from '../i18n.js';
import { billLineSchema, billPersonSchema, billTotalsSchema } from './bill.js';

/**
 * A table's bill as it is kept when the table closes, and each person's receipt (P5-T04.a,
 * ADR-073; GROUP_ORDERING §8, "Close"). A receipt is always made from the same document: worked
 * out now while the table is open, read from `bill_snapshots` once it closed.
 *
 * A receipt says its VAT as the bill does (the owner, 2026-12-24): a line of its own where the
 * restaurant adds it on top of its prices, "incl. VAT" where the prices hold it.
 */

/** How long a receipt can be opened after the table closed (GROUP_ORDERING §8). */
export const RECEIPT_VALID_DAYS = 30;
const DAY_MS = 86_400_000;

const minor = z.int();
const secondarySchema = z
  .object({ currency: z.enum(CURRENCIES), minor })
  .nullable() satisfies z.ZodType<BillSecondaryAmount | null>;

// ── What is kept ─────────────────────────────────────────────────────────────────────────────

const billSchema = billTotalsSchema.extend({
  currency: z.enum(CURRENCIES),
  taxInclusive: z.boolean(),
  splitMode: z.enum(SPLIT_MODES),
  customLeftMinor: minor.nullable(),
  lines: z.array(billLineSchema),
  people: z.array(billPersonSchema),
}) satisfies z.ZodType<Bill>;

/**
 * `bill_snapshots.data`: `computeBill()`'s whole answer with the names it needs to be read years
 * later, when dishes, tables and the restaurant may be called something else. No payment reference,
 * tip or cash: those stay in `payments`.
 */
export const billDocumentSchema = z.object({
  v: z.literal(1),
  sessionId: z.uuid(),
  restaurant: z.object({ name: localizedTextViewSchema, timezone: z.string() }),
  table: z.object({ label: z.string() }),
  /** Whether people see who paid for them: not where each phone orders on its own (ADR-067). */
  groupOrdering: z.boolean(),
  openedAt: z.iso.datetime(),
  /** Null while the table is open. */
  closedAt: z.iso.datetime().nullable(),
  /** LBP per USD the bill was worked out with. */
  lbpRate: z.int().positive(),
  serviceBps: z.int(),
  /** Missing in bills kept before receipts said their VAT again: its line then has no rate. */
  taxBps: z.int().optional(),
  /** Everyone with a card on the bill, in join order. */
  people: z.array(z.object({ id: z.uuid(), displayName: z.string() })),
  /** The bill's dishes, in the order they were made. */
  dishes: z.array(
    z.object({
      itemId: z.uuid(),
      quantity: z.int().positive(),
      name: localizedTextViewSchema,
      variantName: localizedTextViewSchema.nullable(),
      options: z.array(localizedTextViewSchema),
    }),
  ),
  /** The payments that count, oldest first: how, and how much of the bill. */
  payments: z.array(z.object({ method: z.enum(PAYMENT_METHODS), amountMinor: minor })),
  bill: billSchema,
});
export type BillDocument = z.infer<typeof billDocumentSchema>;

// ── One person's receipt ─────────────────────────────────────────────────────────────────────

/** `GET /v1/public/receipts/{token}`: one person's part and nobody else's dishes. */
export const receiptSchema = z.object({
  restaurant: z.object({
    name: localizedTextViewSchema,
    timezone: z.string(),
    /** The restaurant's language now: what a reader who never chose one sees (the owner). */
    defaultLocale: z.enum(LOCALES),
  }),
  table: z.object({ label: z.string() }),
  displayName: z.string(),
  openedAt: z.iso.datetime(),
  /** Null while the table is still open: the receipt can still change. */
  closedAt: z.iso.datetime().nullable(),
  currency: z.enum(CURRENCIES),
  lbpRate: z.int().positive(),
  lines: z.array(
    z.object({
      quantity: z.int().positive(),
      name: localizedTextViewSchema,
      variantName: localizedTextViewSchema.nullable(),
      options: z.array(localizedTextViewSchema),
      /** Their part of a shared dish; 1 of 1 when it was theirs alone. */
      weight: z.int(),
      totalWeight: z.int(),
      amountMinor: minor,
    }),
  ),
  /** The lines added up, before `discountMinor`. */
  itemsMinor: minor,
  discountMinor: minor,
  subtotalMinor: minor,
  serviceMinor: minor,
  /** The VAT on what they had: inside the amounts above, or added to them (`taxInclusive`). */
  taxMinor: minor,
  taxInclusive: z.boolean(),
  /** What they had. It differs from `totalMinor` where the table did not split by person. */
  ownTotalMinor: minor,
  splitMode: z.enum(SPLIT_MODES),
  /** What they were asked to pay. */
  totalMinor: minor,
  secondary: secondarySchema,
  /** What was paid of it; anything above their part was given back and is not in it. */
  paidMinor: minor,
  dueMinor: minor,
  status: z.enum(BILL_PERSON_STATUSES),
  /**
   * The names of who paid for them; empty unless `covered_by`, and always where each phone orders
   * on its own (ADR-067).
   */
  coveredBy: z.array(z.string()),
});
export type Receipt = z.infer<typeof receiptSchema>;

/** Someone with nothing on the bill, nothing to pay and nothing paid has no receipt. */
export function hasReceipt(card: Pick<BillPerson, 'items' | 'totalMinor' | 'paidMinor'>): boolean {
  return card.items.length > 0 || card.totalMinor > 0 || card.paidMinor > 0;
}

/**
 * One person's receipt, or null when they have none. `defaultLocale` is the restaurant's as it is
 * now: how the page opens, and no part of the bill that was kept.
 */
export function receiptOf(
  document: BillDocument,
  participantId: string,
  defaultLocale: Locale,
): Receipt | null {
  const { bill, people, dishes, groupOrdering } = document;
  const card = bill.people.find((person) => person.participantId === participantId);
  const names = new Map(people.map((person) => [person.id, person.displayName]));
  const displayName = names.get(participantId);
  if (!card || displayName === undefined || !hasReceipt(card)) return null;
  const dishById = new Map(dishes.map((dish) => [dish.itemId, dish]));
  return {
    restaurant: { ...document.restaurant, defaultLocale },
    table: document.table,
    displayName,
    openedAt: document.openedAt,
    closedAt: document.closedAt,
    currency: bill.currency,
    lbpRate: document.lbpRate,
    lines: card.items.map(({ itemId, weight, totalWeight, amountMinor }) => {
      const dish = dishById.get(itemId);
      if (!dish) throw new Error('a line of the bill has no dish');
      const { quantity, name, variantName, options } = dish;
      return { quantity, name, variantName, options, weight, totalWeight, amountMinor };
    }),
    itemsMinor: card.itemsMinor,
    discountMinor: card.discountMinor,
    subtotalMinor: card.subtotalMinor,
    serviceMinor: card.serviceMinor,
    taxMinor: card.taxMinor,
    taxInclusive: bill.taxInclusive,
    ownTotalMinor: card.ownTotalMinor,
    splitMode: bill.splitMode,
    totalMinor: card.totalMinor,
    secondary: card.secondary,
    paidMinor: card.paidMinor - card.overpaidMinor,
    dueMinor: card.dueMinor,
    status: card.status,
    coveredBy: groupOrdering ? card.coveredByIds.flatMap((id) => names.get(id) ?? []) : [],
  };
}

/**
 * Whether a table's receipts can no longer be opened: 30 days after it closed. A table nobody ever
 * closed counts from when it opened.
 */
export function receiptsExpired(
  { openedAt, closedAt }: { openedAt: Date; closedAt: Date | null },
  now: Date,
): boolean {
  return now.getTime() >= (closedAt ?? openedAt).getTime() + RECEIPT_VALID_DAYS * DAY_MS;
}

/**
 * `GET /v1/public/sessions/{sid}/receipt`: the reader's own receipt link, once their part is paid
 * or the table closed; null before, and for someone who has none.
 */
export const myReceiptSchema = z.object({ receiptUrl: z.url().nullable() });
export type MyReceipt = z.infer<typeof myReceiptSchema>;

/** The languages staff can print a bill in. */
export const RECEIPT_PDF_LANGUAGES = ['en', 'ar'] as const;
export type ReceiptPdfLanguage = (typeof RECEIPT_PDF_LANGUAGES)[number];

/** `GET /v1/restaurants/{rid}/sessions/{sid}/receipt.pdf`; the restaurant's own language else. */
export const receiptPdfQuerySchema = z.strictObject({
  lang: z.enum(RECEIPT_PDF_LANGUAGES).optional(),
});
export type ReceiptPdfQuery = z.infer<typeof receiptPdfQuerySchema>;
