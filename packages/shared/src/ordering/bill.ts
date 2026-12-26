import { z } from 'zod';

import {
  type Bill,
  BILL_PERSON_STATUSES,
  type BillPerson,
  type BillSecondaryAmount,
} from '../billing/compute-bill.js';
import { LBP_ROUNDING_MODES } from '../dto/restaurants.js';
import {
  CURRENCIES,
  DISCOUNT_SCOPES,
  DISCOUNT_TYPES,
  PAYMENT_METHODS,
  type PaymentMethod,
  SPLIT_MODES,
} from '../enums.js';
import { type SessionBillSummary, sessionStateSessionSchema } from '../sessions.js';

/**
 * Asking for the bill and reading it (P5-T02.a, ADR-070), "I'll pay for…" notes (ADR-071), and
 * staff's payments and discounts (P5-T03.a, ADR-072).
 * The amounts are `computeBill()`'s, worked out by the API from the database and never from what a
 * phone sent. Dishes' names are not repeated here: a line's `itemId` is the state's (and the staff
 * detail's) item.
 */

/** Bill reads one person may make in a minute (API §8). */
export const BILL_READS_PER_MINUTE = 30;
/** Times one person may ask for the bill in a minute (API §8): staff can reopen it in between. */
export const BILL_REQUESTS_PER_MINUTE = 2;
/**
 * Times one person may change the split or their "I'll pay for…" note in a minute (API §8). Each
 * change makes every open Bill tab at the table read again, so it stays well under
 * `BILL_READS_PER_MINUTE` (security review of Phase 5, L1).
 */
export const BILL_CHANGES_PER_MINUTE = 10;
/** People one note pays for at most: as many as a table holds. */
export const MAX_NOTE_TARGETS = 20;
/** Custom amounts one split names at most: everyone who was ever at the table, with room. */
export const MAX_CUSTOM_AMOUNTS = 100;
/** The largest amount: a whole 32-bit integer, like every stored amount. */
const MAX_AMOUNT = 2_147_483_647;
/** People one payment pays for at most: more than a table holds, and its event stays small. */
export const MAX_PAYMENT_PARTS = 50;
/** Why staff voided a payment or gave a discount, in a few words. */
export const MAX_BILL_REASON_LENGTH = 140;
/** A Whish, OMT, card or bank reference. */
export const MAX_PAYMENT_REFERENCE_LENGTH = 64;
/** How many of a reference's last characters staff see again. */
const REFERENCE_ENDING_LENGTH = 4;
/** 100 % in basis points. */
const FULL_PERCENT_BPS = 10_000;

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

const cashSchema = z.object({ currency: z.enum(CURRENCIES), amount: minor });

/** A payment as staff read it (P5-T03.a, ADR-072); voided ones stay in the list, marked. */
export const staffPaymentSchema = z.object({
  id: z.uuid(),
  method: z.enum(PAYMENT_METHODS),
  /** What it pays of the bill, without the tip. */
  amountMinor: minor,
  allocations: z.array(z.object({ participantId: z.uuid(), amountMinor: minor })),
  tipMinor: minor,
  /** Whose money it was; null when staff did not say. */
  payerParticipantId: z.uuid().nullable(),
  /** The cash handed over and handed back; null for any other way to pay. */
  tendered: z.array(cashSchema).nullable(),
  changeGiven: z.array(cashSchema).nullable(),
  /** LBP per USD it was worked out with. */
  lbpRate: z.int().positive().nullable(),
  /**
   * The reference's last characters, never the whole of it; empty when it is too short to hide
   * any of it, null when there is none.
   */
  referenceEnding: z.string().nullable(),
  recordedAt: z.iso.datetime(),
  voidedAt: z.iso.datetime().nullable(),
  voidReason: z.string().nullable(),
});
export type StaffPayment = z.infer<typeof staffPaymentSchema>;

/** A discount in force, as staff read it (P5-T03.a, ADR-072). */
export const staffDiscountSchema = z.object({
  id: z.uuid(),
  scope: z.enum(DISCOUNT_SCOPES),
  /** The line or the person; null for the whole bill. */
  targetId: z.uuid().nullable(),
  type: z.enum(DISCOUNT_TYPES),
  /** Basis points for `percent`, minor units for `amount`. */
  value: z.int(),
  reason: z.string(),
  createdAt: z.iso.datetime(),
});
export type StaffDiscount = z.infer<typeof staffDiscountSchema>;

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
  /**
   * People who had paid all they were asked for and owe again, because more came on the bill since
   * (GROUP_ORDERING E9).
   */
  owesAgainIds: z.array(z.uuid()),
  /** Every payment and the discounts in force, oldest first; null on a phone. */
  staff: z
    .object({ payments: z.array(staffPaymentSchema), discounts: z.array(staffDiscountSchema) })
    .nullable(),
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

/**
 * The ways to pay staff choose from. Cash is one of them, whatever it was paid in: what changed
 * hands is kept by currency, and says which drawer it went to (ADR-072).
 */
export const PAYMENT_CHOICES = ['cash', 'card', 'whish', 'omt', 'bank_transfer', 'other'] as const;
export type PaymentChoice = (typeof PAYMENT_CHOICES)[number];

/** Cash in dollars, pounds or both, each currency once. */
const cashBodySchema = z
  .array(
    z.strictObject({
      currency: z.enum(CURRENCIES),
      /** Cents for dollars, whole pounds for pounds. */
      amount: z.int().min(1).max(MAX_AMOUNT),
    }),
  )
  .max(CURRENCIES.length)
  .refine((cash) => new Set(cash.map((entry) => entry.currency)).size === cash.length, {
    error: 'Name each currency once',
  });

/** Digits with single spaces or dashes between them, as a card's number is written. */
const DIGIT_RUN = /\d(?:[ -]?\d)*/g;
/** How long a card's number is: 16 digits above all, 15 at one company, 13 to 19 at others. */
const CARD_NUMBER_LENGTHS = { min: 13, max: 19, usual: [15, 16] };

/** The check every card number passes, and one number in ten otherwise (Luhn). */
function passesCardCheck(digits: string): boolean {
  let sum = 0;
  for (const [fromEnd, digit] of Array.from(digits).reverse().entries()) {
    const value = fromEnd % 2 === 1 ? Number(digit) * 2 : Number(digit);
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
}

/**
 * Whether a card's whole number is in a text. It is never kept (security review of Phase 5, L4): a
 * slip shows its end and an approval code, which is what a reference is for.
 */
export function holdsCardNumber(text: string): boolean {
  const { min, max, usual } = CARD_NUMBER_LENGTHS;
  return [...text.matchAll(DIGIT_RUN)].some(([run]) => {
    const digits = run.replace(/\D/g, '');
    // Its expiry may be written after it, so the usual lengths are looked for at its start too.
    return [digits.length, ...usual].some(
      (length) =>
        length >= min &&
        length <= max &&
        length <= digits.length &&
        /^[2-6]/.test(digits) &&
        passesCardCheck(digits.slice(0, length)),
    );
  });
}

/** `POST /v1/restaurants/{rid}/sessions/{sid}/payments`: staff record a payment (ADR-072). */
export const recordPaymentBodySchema = z
  .strictObject({
    method: z.enum(PAYMENT_CHOICES),
    /** Who it pays for and how much of what they still owe. */
    allocations: z
      .array(
        z.strictObject({ participantId: z.uuid(), amountMinor: z.int().min(1).max(MAX_AMOUNT) }),
      )
      .min(1)
      .max(MAX_PAYMENT_PARTS)
      .refine((parts) => new Set(parts.map((part) => part.participantId)).size === parts.length, {
        error: 'Name each person once',
      }),
    /** Whose money it is, when staff know. */
    payerParticipantId: z.uuid().nullable().optional(),
    tipMinor: z.int().min(0).max(MAX_AMOUNT).optional(),
    /** For cash, and only for it: what was handed over, and what was handed back. */
    tendered: cashBodySchema.optional(),
    changeGiven: cashBodySchema.optional(),
    /** For anything but cash. Never logged, never in an event. */
    externalReference: z
      .string()
      .trim()
      .min(1)
      .max(MAX_PAYMENT_REFERENCE_LENGTH)
      .nullable()
      .optional(),
  })
  .refine(
    ({ method, tendered = [] }) =>
      method === 'cash' ? tendered.length > 0 : tendered.length === 0,
    { path: ['tendered'], error: 'The cash handed over goes with cash, and only with it' },
  )
  .refine((body) => body.method === 'cash' || (body.changeGiven ?? []).length === 0, {
    path: ['changeGiven'],
    error: 'Only cash gives change',
  })
  .refine((body) => body.method !== 'cash' || (body.externalReference ?? null) === null, {
    path: ['externalReference'],
    error: 'Cash has no reference',
  })
  .refine((body) => body.method !== 'card' || !holdsCardNumber(body.externalReference ?? ''), {
    path: ['externalReference'],
    error: 'A card number is never kept: write what the slip says',
  })
  .refine(
    ({ allocations, tipMinor = 0 }) =>
      allocations.reduce((sum, part) => sum + part.amountMinor, tipMinor) <= MAX_AMOUNT,
    { path: ['allocations'], error: 'Too large an amount' },
  );
export type RecordPaymentBody = z.input<typeof recordPaymentBodySchema>;

/** Why staff changed a bill, or closed a table with money still to pay. */
export const billReasonSchema = z.string().trim().min(1).max(MAX_BILL_REASON_LENGTH);

/** `POST /v1/restaurants/{rid}/payments/{id}/void`: a manager takes a payment back (ADR-072). */
export const voidPaymentBodySchema = z.strictObject({ reason: billReasonSchema });
export type VoidPaymentBody = z.input<typeof voidPaymentBodySchema>;

/** `POST /v1/restaurants/{rid}/sessions/{sid}/discounts`: a manager's discount (ADR-072). */
export const applyDiscountBodySchema = z
  .strictObject({
    scope: z.enum(DISCOUNT_SCOPES),
    /** The line or the person; none for the whole bill. */
    targetId: z.uuid().nullable().optional(),
    type: z.enum(DISCOUNT_TYPES),
    /** Basis points for `percent` (1000 = 10 %), minor units for `amount`. */
    value: z.int().min(1).max(MAX_AMOUNT),
    reason: billReasonSchema,
  })
  .refine((body) => (body.scope === 'bill') === ((body.targetId ?? null) === null), {
    path: ['targetId'],
    error: 'Name the dish or the person, and nobody for the whole bill',
  })
  .refine((body) => body.type !== 'percent' || body.value <= FULL_PERCENT_BPS, {
    path: ['value'],
    error: 'At most 100 %',
  });
export type ApplyDiscountBody = z.input<typeof applyDiscountBodySchema>;

/** `…/payments/{id}/…` and `…/discounts/{id}` of one restaurant. */
export const billEntryParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });

/**
 * The stored method: cash counts under dollars as soon as there are dollars in it. The daily
 * report counts each drawer from what changed hands, not from this.
 */
export function storedPaymentMethod(
  choice: PaymentChoice,
  tendered: readonly { currency: string }[],
): PaymentMethod {
  if (choice !== 'cash') return choice;
  return tendered.some(({ currency }) => currency === 'USD') ? 'cash_usd' : 'cash_lbp';
}

/** What staff see of a reference again (`StaffPayment.referenceEnding`). */
export function referenceEnding(reference: string | null): string | null {
  if (reference === null) return null;
  return reference.length > REFERENCE_ENDING_LENGTH
    ? reference.slice(-REFERENCE_ENDING_LENGTH)
    : '';
}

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

/** A payment as the bill counts it, with what each person was asked for when it was recorded. */
export interface PaymentParts {
  id: string;
  recordedAt: Date;
  voidedAt: Date | null;
  allocations: readonly { participantId: string; partMinor?: number }[];
}

/**
 * Who had paid all they were asked for and owes again (E9): what is paid for them still covers
 * their part as it stood at their last payment, and their part has grown since. Someone who only
 * paid a part of it, or whose payment was voided, is not among them.
 */
export function owesAgain(bill: Pick<Bill, 'people'>, payments: readonly PaymentParts[]): string[] {
  const counted = payments
    .filter((payment) => payment.voidedAt === null)
    .sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime() || (a.id < b.id ? 1 : -1));
  return bill.people
    .filter(({ participantId, paidMinor, dueMinor }) => {
      if (dueMinor === 0) return false;
      const last = counted
        .flatMap((payment) => payment.allocations)
        .find((part) => part.participantId === participantId);
      return last?.partMinor !== undefined && paidMinor >= last.partMinor;
    })
    .map((card) => card.participantId);
}

/** The people of `ids` who have no card on the bill, so nobody can pay for them. */
export function withoutBillCard(bill: Pick<Bill, 'people'>, ids: readonly string[]): string[] {
  const cards = new Set(bill.people.map((card) => card.participantId));
  return ids.filter((id) => !cards.has(id));
}
