import { type components } from '@radd/api-client';
import {
  type Currency,
  type DiscountScope,
  type DiscountType,
  holdsPermission,
  MAX_BILL_REASON_LENGTH,
  type MemberRole,
  moneyInputValue,
  parseMoney,
  type SplitMode,
  sumMinor,
} from '@radd/shared';

import { percentToBps } from './numbers';
import { owing, type StaffBill } from './table-bill';

/**
 * What staff change on a bill besides payments (P5-T03.c, ADR-072; GROUP_ORDERING §7.3, §8), pure
 * so it is tested without a browser: who may give discounts and void payments, and what was typed
 * read as a discount or a split. The amounts are the API's; it checks everything again.
 */

export type BillDiscount = NonNullable<StaffBill['staff']>['discounts'][number];
export type ApplyDiscountBody = components['schemas']['ApplyDiscountBodyDto'];
export type CloseTableBody = components['schemas']['CloseSessionBodyDto'];
export type SetSplitBody = components['schemas']['StaffSetSplitModeBodyDto'];

// ── Who may ───────────────────────────────────────────────────────────────────────────────────

/** What the reader may do on a bill that floor staff may not. */
export interface BillPowers {
  discount: boolean;
  voidPayment: boolean;
  /** Closing the table with money still to pay (P5-T04.a, ADR-073). */
  forceClose: boolean;
}

/** The screen's buttons only: the API decides again on every call. */
export function billPowers(member: { role: MemberRole; pinSession: boolean } | null): BillPowers {
  if (!member) return { discount: false, voidPayment: false, forceClose: false };
  const actor = { kind: 'member', userId: '', organizationId: '', ...member } as const;
  return {
    discount: holdsPermission(actor, 'discount.apply'),
    voidPayment: holdsPermission(actor, 'payment.void'),
    forceClose: holdsPermission(actor, 'session.force_close'),
  };
}

/** A reason as it is sent; null while there is none. */
export function billReason(text: string): string | null {
  const reason = text.trim();
  return reason === '' || reason.length > MAX_BILL_REASON_LENGTH ? null : reason;
}

// ── Closing the table (P5-T04.a, ADR-073) ─────────────────────────────────────────────────────

export interface CloseReading {
  /** Who still has something to pay. */
  owing: { participantId: string; amountMinor: number }[];
  /** Whom staff owe money back, since they paid above their part. */
  toReturn: { participantId: string; amountMinor: number }[];
  /** Only a manager's reason closes this table. */
  needsReason: boolean;
  /** What to send; null while the table cannot be closed by this person, or not without a reason. */
  body: CloseTableBody | null;
}

/**
 * Whether the table can be closed as its bill stands now. Staff read whom money goes back to right
 * above the button, so closing says that it was given back. The API decides again.
 */
export function readClose(
  bill: Pick<StaffBill, 'people'>,
  typed: string,
  powers: Pick<BillPowers, 'forceClose'>,
): CloseReading {
  const owes = owing(bill).map(({ participantId, dueMinor }) => ({
    participantId,
    amountMinor: dueMinor,
  }));
  const toReturn = bill.people
    .filter((card) => card.overpaidMinor > 0)
    .map(({ participantId, overpaidMinor }) => ({ participantId, amountMinor: overpaidMinor }));
  const needsReason = owes.length > 0;
  const returned = toReturn.length > 0 ? { overpaidReturned: true } : {};
  const reason = billReason(typed);
  let body: CloseTableBody | null = returned;
  if (needsReason) {
    body = powers.forceClose && reason !== null ? { force: true, reason, ...returned } : null;
  }
  return { owing: owes, toReturn, needsReason, body };
}

// ── A discount ────────────────────────────────────────────────────────────────────────────────

export interface DiscountDraft {
  scope: DiscountScope;
  /** The dish or the person; null for the whole bill, and until one is chosen. */
  targetId: string | null;
  type: DiscountType;
  value: string;
  reason: string;
}

export function newDiscount(scope: DiscountScope, targetId: string | null = null): DiscountDraft {
  return { scope, targetId, type: 'percent', value: '', reason: '' };
}

/** What a discount of this kind can be for: the bill's dishes, or the people who had something. */
export function discountTargets(
  bill: Pick<StaffBill, 'lines' | 'people'>,
  scope: DiscountScope,
): string[] {
  if (scope === 'item') return bill.lines.map((line) => line.itemId);
  if (scope === 'participant') {
    return bill.people.filter((card) => card.itemsMinor > 0).map((card) => card.participantId);
  }
  return [];
}

export type DiscountProblem =
  /** Nothing typed, or 0. */
  | 'missing'
  | 'invalid'
  /** More than 100 %, or more than what it is for costs: a slip of the finger. */
  | 'over';

export interface DiscountReading {
  /** The dish or the person is still to choose, or is no longer on the bill. */
  targetMissing: boolean;
  problem: DiscountProblem | null;
  reasonMissing: boolean;
  /** What the discount is for costs before it; null until that is known. */
  costMinor: number | null;
  /** Discounts already there for the same thing: this one adds to them (ADR-069). */
  already: BillDiscount[];
  /** What to send; null while something is missing or wrong. */
  body: ApplyDiscountBody | null;
}

function costOf(
  bill: Pick<StaffBill, 'lines' | 'people' | 'totals'>,
  { scope, targetId }: Pick<DiscountDraft, 'scope' | 'targetId'>,
): number | null {
  if (scope === 'bill') return bill.totals?.itemsMinor ?? null;
  if (scope === 'item') {
    return bill.lines.find((line) => line.itemId === targetId)?.grossMinor ?? null;
  }
  return bill.people.find((card) => card.participantId === targetId)?.itemsMinor ?? null;
}

const FULL_PERCENT_BPS = 10_000;

function readValue(
  { type, value }: Pick<DiscountDraft, 'type' | 'value'>,
  currency: Currency,
  costMinor: number | null,
): { amount: number; problem: DiscountProblem | null } {
  const wrong = (problem: DiscountProblem) => ({ amount: 0, problem });
  if (value.trim() === '') return wrong('missing');
  let amount: number | null;
  if (type === 'percent') {
    amount = percentToBps(value);
  } else {
    const parsed = parseMoney(value, currency);
    amount = parsed.ok ? parsed.minor : null;
  }
  if (amount === null) return wrong('invalid');
  if (amount === 0) return wrong('missing');
  const most = type === 'percent' ? FULL_PERCENT_BPS : costMinor;
  return { amount, problem: most !== null && amount > most ? 'over' : null };
}

/** What a manager typed, read against the bill as it is now. */
export function readDiscount(
  bill: Pick<StaffBill, 'lines' | 'people' | 'totals' | 'money' | 'staff'>,
  draft: DiscountDraft,
): DiscountReading {
  const { scope, type } = draft;
  const targetId = scope === 'bill' ? null : draft.targetId;
  const targetMissing =
    scope !== 'bill' && (targetId === null || !discountTargets(bill, scope).includes(targetId));
  const costMinor = targetMissing ? null : costOf(bill, { scope, targetId });
  const { amount, problem } = readValue(draft, bill.money.currency, costMinor);
  const reason = billReason(draft.reason);
  const already = targetMissing
    ? []
    : (bill.staff?.discounts ?? []).filter(
        (discount) => discount.scope === scope && discount.targetId === targetId,
      );
  const ready = !targetMissing && problem === null && reason !== null;
  return {
    targetMissing,
    problem,
    reasonMissing: reason === null,
    costMinor,
    already,
    body: ready ? { scope, targetId, type, value: amount, reason } : null,
  };
}

// ── How the bill is split ─────────────────────────────────────────────────────────────────────

export interface SplitDraft {
  mode: SplitMode;
  /** For an equal split: also people who had nothing. */
  includeEveryone: boolean;
  /** Each person's part as typed; whoever is not here keeps the part shown for them. */
  amounts: Readonly<Record<string, string>>;
}

export function newSplit({ split }: Pick<StaffBill, 'split'>): SplitDraft {
  return { mode: split.chosen, includeEveryone: split.includeEveryone, amounts: {} };
}

export interface SplitPart {
  participantId: string;
  /** What the field shows. */
  text: string;
  amountMinor: number;
  invalid: boolean;
}

export interface SplitReading {
  parts: SplitPart[];
  /**
   * What is still to share out, below 0 when the parts come to more than the bill; null while a
   * part is not an amount.
   */
  leftMinor: number | null;
  /** What to send; null while custom parts do not come exactly to the bill. */
  body: SetSplitBody | null;
}

/**
 * How staff want the bill split, read against the bill as it is now. Custom parts start with what
 * staff set before, also when the bill changed since and they no longer add up, else with what
 * each person pays now.
 */
export function readSplit(
  bill: Pick<StaffBill, 'people' | 'totals' | 'split' | 'money'>,
  { mode, includeEveryone, amounts }: SplitDraft,
): SplitReading {
  const { currency } = bill.money;
  const before = bill.split.chosen === 'custom' ? bill.split.customAmounts : null;
  const partNow = (participantId: string, totalMinor: number): number =>
    before
      ? (before.find((entry) => entry.participantId === participantId)?.amountMinor ?? 0)
      : totalMinor;
  const parts = bill.people.map(({ participantId, totalMinor }): SplitPart => {
    const typed = amounts[participantId];
    if (typed === undefined) {
      const amountMinor = partNow(participantId, totalMinor);
      const text = moneyInputValue(amountMinor, currency);
      return { participantId, text, amountMinor, invalid: false };
    }
    const parsed = parseMoney(typed, currency);
    // Left empty, someone pays nothing.
    const amountMinor = parsed.ok ? parsed.minor : parsed.error === 'empty' ? 0 : null;
    return {
      participantId,
      text: typed,
      amountMinor: amountMinor ?? 0,
      invalid: amountMinor === null,
    };
  });
  const totalMinor = bill.totals?.totalMinor ?? 0;
  const leftMinor = parts.some((part) => part.invalid)
    ? null
    : totalMinor - sumMinor(parts.map((part) => part.amountMinor));

  const body = (): SetSplitBody | null => {
    if (mode === 'by_person') return { mode };
    if (mode === 'equal') return { mode, includeEveryone };
    if (leftMinor !== 0 || totalMinor === 0) return null;
    return {
      mode,
      customAmounts: parts
        .filter((part) => part.amountMinor > 0)
        .map(({ participantId, amountMinor }) => ({ participantId, amountMinor })),
    };
  };
  return { parts, leftMinor, body: body() };
}
