import { type components } from '@radd/api-client';
import {
  type BillPersonStatus,
  type CashAmount,
  cashDifference,
  CURRENCIES,
  type Currency,
  holdsCardNumber,
  lbpToUsd,
  moneyInputValue,
  parseMoney,
  PAYMENT_CHOICES,
  type PaymentChoice,
  type PaymentMethod,
  shareFraction,
  suggestChange,
  sumMinor,
  toSecondary,
} from '@radd/shared';
import { type StatusTone } from '@radd/ui';

import { type DetailLine, type DetailPerson, type TableDetail } from './table-detail';

/**
 * The staff bill screen's rules (P5-T03.b, ADR-072; GROUP_ORDERING §8, §12), pure so they are
 * tested without a browser: the cards, whom a payment starts with, and what staff typed read as a
 * payment. What people owe is the API's (`computeBill`); the cash is checked with the same
 * functions the API runs, so what can be saved here is what the API takes.
 */

export type StaffBill = components['schemas']['TableBillDto'];
export type StaffBillPerson = StaffBill['people'][number];
export type BillNote = StaffBill['notes'][number];
export type RecordedPayment = NonNullable<StaffBill['staff']>['payments'][number];
export type RecordPaymentBody = components['schemas']['RecordPaymentBodyDto'];

// ── The print ─────────────────────────────────────────────────────────────────────────────────

/**
 * Where the whole bill opens as a PDF (P5-T04.b, ADR-073): at the API for a signed-in browser, at
 * the console's own address for a shared tablet's PIN session, whose relay holds the device cookie
 * (ADR-026). It names no language, so it prints in the restaurant's own.
 */
export function billPrintUrl({
  apiUrl,
  restaurantId,
  sessionId,
  pinSession,
}: {
  apiUrl: string;
  restaurantId: string;
  sessionId: string;
  pinSession: boolean;
}): string {
  const path = `/v1/restaurants/${restaurantId}/sessions/${sessionId}/receipt.pdf`;
  return pinSession ? path : new URL(path, apiUrl).href;
}

// ── The cards ─────────────────────────────────────────────────────────────────────────────────

const STATUS_TONES: Record<BillPersonStatus, StatusTone> = {
  unpaid: 'draft',
  partial: 'waiting',
  paid: 'ready',
  covered_by: 'ready',
};

export function billStatusTone(status: BillPersonStatus): StatusTone {
  return STATUS_TONES[status];
}

export interface StaffBillCard {
  card: StaffBillPerson;
  /** Null for someone the table's detail does not list (yet). */
  person: DetailPerson | null;
  lines: {
    itemId: string;
    /** The dish as the detail holds it; missing for a moment when the bill is ahead of it. */
    item: DetailLine | null;
    /** "⅓" of a shared dish; null when it is theirs alone. */
    part: string | null;
    amountMinor: number;
  }[];
  /** Null for someone with nothing to pay and nothing paid. */
  status: BillPersonStatus | null;
  /** They had paid, and more came on their bill since (E9). */
  owesAgain: boolean;
}

/** Everyone with something on the bill or a part to pay, in the order they joined. */
export function staffBillCards(
  bill: Pick<StaffBill, 'people' | 'owesAgainIds'>,
  detail: Pick<TableDetail, 'participants' | 'items'>,
): StaffBillCard[] {
  const items = new Map(detail.items.map((item) => [item.id, item]));
  const people = new Map(detail.participants.map((person) => [person.id, person]));
  return bill.people
    .map((card) => ({
      card,
      person: people.get(card.participantId) ?? null,
      lines: card.items.map(({ itemId, weight, totalWeight, amountMinor }) => ({
        itemId,
        item: items.get(itemId) ?? null,
        part: weight === totalWeight ? null : shareFraction(weight, totalWeight).text,
        amountMinor,
      })),
      status: card.totalMinor > 0 || card.paidMinor > 0 ? card.status : null,
      owesAgain: bill.owesAgainIds.includes(card.participantId),
    }))
    .filter(({ lines, status }) => lines.length > 0 || status !== null);
}

/** Who still owes something: the people a payment can be for. */
export function owing(bill: Pick<StaffBill, 'people'>): StaffBillPerson[] {
  return bill.people.filter((card) => card.dueMinor > 0);
}

// ── A payment as staff type it ────────────────────────────────────────────────────────────────

/** Cash as typed, by currency. */
export type CashText = Record<Currency, string>;
const NO_CASH: CashText = { USD: '', LBP: '' };

export interface PaymentDraft {
  /** Who it is for, with the amount staff typed; null follows what the person owes. */
  people: Readonly<Record<string, string | null>>;
  /** Whose money it is; null when staff do not say. */
  payerId: string | null;
  method: PaymentChoice;
  tip: string;
  tendered: CashText;
  /** The change staff hand back; null follows the first suggestion. */
  change: CashText | null;
  reference: string;
}

/** The way to pay behind a note's hint: cash is one of them, whatever the currency. */
export function choiceOf(hint: PaymentMethod | null): PaymentChoice {
  if (hint === null) return 'cash';
  return PAYMENT_CHOICES.find((choice) => choice === hint) ?? 'cash';
}

function draftOf(
  bill: Pick<StaffBill, 'people'>,
  participantIds: readonly string[],
  payerId: string | null,
  method: PaymentChoice,
): PaymentDraft {
  const chosen = owing(bill).filter((card) => participantIds.includes(card.participantId));
  return {
    people: Object.fromEntries(chosen.map((card) => [card.participantId, null])),
    payerId,
    method,
    tip: '',
    tendered: NO_CASH,
    change: null,
    reference: '',
  };
}

/** "Rami will pay for Rami and Nour · Whish": those of them who still owe, paid by Rami. */
export function draftFromNote(bill: Pick<StaffBill, 'people'>, note: BillNote): PaymentDraft {
  return draftOf(bill, note.forParticipantIds, note.payerParticipantId, choiceOf(note.methodHint));
}

/**
 * A payment started on someone's card: whom they said they would pay for, when that includes
 * themselves, else for themselves.
 */
export function draftForPerson(
  bill: Pick<StaffBill, 'people' | 'notes'>,
  participantId: string,
): PaymentDraft {
  const note = bill.notes.find(
    (entry) =>
      entry.payerParticipantId === participantId && entry.forParticipantIds.includes(participantId),
  );
  return note ? draftFromNote(bill, note) : draftOf(bill, [participantId], participantId, 'cash');
}

/** Everyone who still owes. Whose money it is, only when a single person is left. */
export function draftForAll(bill: Pick<StaffBill, 'people'>): PaymentDraft {
  const ids = owing(bill).map((card) => card.participantId);
  return draftOf(bill, ids, ids.length === 1 ? (ids[0] ?? null) : null, 'cash');
}

export type AmountProblem =
  /** Nothing typed, or 0. */
  | 'missing'
  | 'invalid'
  /** More than the person owes: the rest is a tip or change (GROUP_ORDERING §8). */
  | 'over';

export interface PaymentPart {
  participantId: string;
  dueMinor: number;
  /** What the field shows. */
  text: string;
  amountMinor: number;
  problem: AmountProblem | null;
}

export type CashState =
  /** No cash typed yet. */
  | 'none'
  | 'invalid'
  /** Not enough was handed over. */
  | 'missing'
  /** Enough, but too much is handed back. */
  | 'change_too_much'
  /** More was kept than the payment: change to give, or a tip. */
  | 'kept_too_much'
  | 'right';

export interface CashReading {
  state: CashState;
  /** How much is missing, handed back too much or kept too much, in the bill's currency. */
  differenceMinor: number;
  /** Ways to give change, the best first. */
  options: CashAmount[][];
  /** The change in the bill's currency, before any note is chosen. */
  changeMinor: number;
  /** What the change fields show: what staff typed, or the first suggestion. */
  change: CashText;
  /** What was handed over and is handed back, as amounts. */
  tendered: CashAmount[];
  changeGiven: CashAmount[];
  invalid: { tendered: Currency[]; change: Currency[] };
}

export interface PaymentReading {
  parts: PaymentPart[];
  /** What is paid of the bill; null while a part is not right or nobody is chosen. */
  amountMinor: number | null;
  tipMinor: number;
  tipInvalid: boolean;
  /** A card's whole number was typed as the reference; it is never kept. */
  referenceIsCard: boolean;
  /** The payment and its tip: what the money has to come to; null as `amountMinor`. */
  toPayMinor: number | null;
  /** Null for any other way to pay. */
  cash: CashReading | null;
  /** What to send; null while something is missing or wrong. */
  body: RecordPaymentBody | null;
}

/** An amount that may be left empty, which is 0; null when it is not one. */
function optionalAmount(text: string, currency: Currency): number | null {
  const parsed = parseMoney(text, currency);
  if (parsed.ok) return parsed.minor;
  return parsed.error === 'empty' ? 0 : null;
}

function partOf(card: StaffBillPerson, typed: string | null, currency: Currency): PaymentPart {
  const { participantId, dueMinor } = card;
  if (typed === null) {
    const text = moneyInputValue(dueMinor, currency);
    return { participantId, dueMinor, text, amountMinor: dueMinor, problem: null };
  }
  const amount = optionalAmount(typed, currency);
  const problem =
    amount === null ? 'invalid' : amount === 0 ? 'missing' : amount > dueMinor ? 'over' : null;
  return { participantId, dueMinor, text: typed, amountMinor: amount ?? 0, problem };
}

function readCash(typed: CashText): { amounts: CashAmount[]; invalid: Currency[] } {
  const amounts: CashAmount[] = [];
  const invalid: Currency[] = [];
  for (const currency of CURRENCIES) {
    const minor = optionalAmount(typed[currency], currency);
    if (minor === null) invalid.push(currency);
    else if (minor > 0) amounts.push({ currency, minor });
  }
  return { amounts, invalid };
}

/** Amounts as the fields show them. */
export function cashText(cash: readonly CashAmount[]): CashText {
  const text = { ...NO_CASH };
  for (const { currency, minor } of cash) text[currency] = moneyInputValue(minor, currency);
  return text;
}

/** How the bill counts cash: its currency, its rate and its rounding of pounds. */
function countingOf({ money }: Pick<StaffBill, 'money'>) {
  return {
    currency: money.currency,
    rate: money.lbpRate,
    rounding: { step: money.lbpRoundingStep, mode: money.lbpRoundingMode },
  };
}

function cashReading(
  bill: Pick<StaffBill, 'money'>,
  draft: Pick<PaymentDraft, 'tendered' | 'change'>,
  toPayMinor: number,
): CashReading {
  const counting = countingOf(bill);
  const tendered = readCash(draft.tendered);
  const suggestion = suggestChange({
    ...counting,
    dueMinor: toPayMinor,
    tendered: tendered.amounts,
  });
  const change = draft.change ?? cashText(suggestion.options[0] ?? []);
  const given = readCash(change);
  const difference = cashDifference({
    ...counting,
    dueMinor: toPayMinor,
    tendered: tendered.amounts,
    changeGiven: given.amounts,
  });
  const state = (): CashState => {
    if (tendered.invalid.length > 0 || given.invalid.length > 0) return 'invalid';
    if (tendered.amounts.length === 0) return 'none';
    if (difference === 0) return 'right';
    if (difference < 0) return 'kept_too_much';
    return given.amounts.length > 0 && suggestion.enough ? 'change_too_much' : 'missing';
  };
  return {
    state: state(),
    differenceMinor: Math.abs(difference),
    options: suggestion.options,
    changeMinor: suggestion.changeMinor,
    change,
    tendered: tendered.amounts,
    changeGiven: given.amounts,
    invalid: { tendered: tendered.invalid, change: given.invalid },
  };
}

const bodyCash = (cash: readonly CashAmount[]) =>
  cash.map(({ currency, minor }) => ({ currency, amount: minor }));

/**
 * What staff typed, read against the bill as it is now: someone another tablet took a payment for
 * meanwhile owes less or drops out, and an amount nobody typed follows what they owe.
 */
export function readPayment(
  bill: Pick<StaffBill, 'people' | 'money'>,
  draft: PaymentDraft,
): PaymentReading {
  const { currency } = bill.money;
  const parts = owing(bill).flatMap((card) => {
    const typed = draft.people[card.participantId];
    return typed === undefined ? [] : [partOf(card, typed, currency)];
  });
  const partsRight = parts.length > 0 && parts.every((part) => part.problem === null);
  const amountMinor = partsRight ? sumMinor(parts.map((part) => part.amountMinor)) : null;
  const tip = optionalAmount(draft.tip, currency);
  const tipMinor = tip ?? 0;
  const toPayMinor = amountMinor === null ? null : amountMinor + tipMinor;
  const cash =
    draft.method === 'cash' && toPayMinor !== null ? cashReading(bill, draft, toPayMinor) : null;
  const reference = draft.reference.trim();
  const referenceIsCard = draft.method === 'card' && holdsCardNumber(reference);

  const ready =
    amountMinor !== null &&
    tip !== null &&
    !referenceIsCard &&
    (draft.method !== 'cash' || cash?.state === 'right');
  const body: RecordPaymentBody | null = ready
    ? {
        method: draft.method,
        allocations: parts.map((part) => ({
          participantId: part.participantId,
          amountMinor: part.amountMinor,
        })),
        payerParticipantId: draft.payerId,
        ...(tipMinor > 0 ? { tipMinor } : {}),
        ...(cash
          ? {
              tendered: bodyCash(cash.tendered),
              ...(cash.changeGiven.length > 0 ? { changeGiven: bodyCash(cash.changeGiven) } : {}),
            }
          : reference === ''
            ? {}
            : { externalReference: reference }),
      }
    : null;
  return {
    parts,
    amountMinor,
    tipMinor,
    tipInvalid: tip === null,
    referenceIsCard,
    toPayMinor,
    cash,
    body,
  };
}

/**
 * The payment's exact amount in each currency, as the bill shows it: "Exact amount" fills one of
 * them in.
 */
export function exactCash(bill: Pick<StaffBill, 'money'>, toPayMinor: number): CashAmount[] {
  const { currency, rate, rounding } = countingOf(bill);
  return CURRENCIES.map((entry) => ({
    currency: entry,
    minor:
      entry === currency
        ? toPayMinor
        : entry === 'LBP'
          ? toSecondary(toPayMinor, rate, rounding.step, rounding.mode)
          : lbpToUsd(toPayMinor, rate),
  })).filter(({ minor }) => minor > 0);
}

/**
 * The guest leaves what is over as a tip: the tip grows by what was kept besides `changeGiven`,
 * and the change stays at that. To the closest cent (or pound), which always comes out.
 */
export function keepAsTip(
  bill: Pick<StaffBill, 'people' | 'money'>,
  draft: PaymentDraft,
  changeGiven: readonly CashAmount[],
): PaymentDraft {
  const kept = { ...draft, change: cashText(changeGiven) };
  const { cash, tipMinor } = readPayment(bill, kept);
  if (cash?.state !== 'kept_too_much') return kept;
  const withTip = (more: number): PaymentDraft => ({
    ...kept,
    tip: moneyInputValue(tipMinor + more, bill.money.currency),
  });
  // The difference counts a part of a cent as one; the closest may be one less.
  const closest = [cash.differenceMinor, cash.differenceMinor - 1]
    .map(withTip)
    .find((next) => readPayment(bill, next).cash?.state === 'right');
  return closest ?? withTip(cash.differenceMinor);
}

/** Ticks or unticks someone; an untouched amount follows what they owe. */
export function togglePerson(
  draft: PaymentDraft,
  participantId: string,
  chosen: boolean,
): PaymentDraft {
  const others = Object.fromEntries(
    Object.entries(draft.people).filter(([id]) => id !== participantId),
  );
  return { ...draft, people: chosen ? { ...others, [participantId]: null } : others };
}
