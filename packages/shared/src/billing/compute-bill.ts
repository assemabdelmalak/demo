import {
  type Currency,
  type DiscountScope,
  type DiscountType,
  type ParticipantStatus,
  type SessionItemStatus,
  type SplitMode,
} from '../enums.js';
import { type RoundingMode, secondaryAmount } from '../money/exchange.js';
import {
  allocate,
  assertAmount,
  byJoinOrder,
  FULL_BPS,
  includedTax,
  type JoinOrdered,
  percentOf,
} from './allocate.js';

/**
 * A table's bill: what each person had, how the table splits it, and what is paid (P5-T01,
 * ADR-069; GROUP_ORDERING §7.1 to §7.4). One pure function: the API's answer is the one that
 * counts, and a phone or tablet runs the same code for an instant preview. Whole minor units only,
 * and every person's part adds up exactly to the bill.
 */

/** Lines the restaurant took on: these are on the bill (GO §3.2). */
export const BILLABLE_LINE_STATUSES = [
  'accepted',
  'preparing',
  'ready',
  'served',
] as const satisfies SessionItemStatus[];

export function isBillableLine(status: SessionItemStatus): boolean {
  return (BILLABLE_LINE_STATUSES as readonly string[]).includes(status);
}

export interface BillParticipantInput extends JoinOrdered {
  status: ParticipantStatus;
  /**
   * Gone, and still part of an equal split (GO §7.3): they left after a payment counted, or one
   * that counts was made for them.
   */
  keepsPart?: boolean;
  /** Came after a payment counted: part of an equal split only once they have something. */
  joinedAfterPayment?: boolean;
}

export interface BillLineInput {
  id: string;
  /** Who ordered it, and pays it all when nobody shares it. */
  ownerId: string;
  /** (unit + options) × quantity, before any discount. */
  lineTotalMinor: number;
  status: SessionItemStatus;
  /** The whole split when it is shared (ADR-062); empty or absent when it is not. */
  shares?: readonly { participantId: string; weight: number }[];
}

export interface BillDiscountInput {
  scope: DiscountScope;
  /** The line or the person; null for the whole bill. */
  targetId: string | null;
  type: DiscountType;
  /** Basis points for `percent` (1000 = 10 %), minor units for `amount`. */
  value: number;
}

export interface BillPaymentInput {
  id: string;
  /** Whose money it was; null when staff did not say. */
  payerId: string | null;
  /** The people it pays for, in the base currency. Tips and change are no part of the bill. */
  allocations: readonly { participantId: string; amountMinor: number }[];
  /** A voided payment pays for nobody. */
  voided: boolean;
}

export interface BillInput {
  /** The restaurant's base currency: every amount below is in its minor units. */
  currency: Currency;
  participants: readonly BillParticipantInput[];
  /** Every line of the session, whatever its status; only billable ones count. */
  items: readonly BillLineInput[];
  /** Discounts in force (not removed ones). */
  discounts: readonly BillDiscountInput[];
  serviceBps: number;
  taxBps: number;
  /** Whether menu prices already hold the tax, which is then shown and never added. */
  taxInclusive: boolean;
  taxAppliesToService: boolean;
  /** The other currency, for display; null when the restaurant hides it or has no rate. */
  secondary: { rate: number; step: number; mode: RoundingMode } | null;
  splitMode: SplitMode;
  /** For `equal`: everyone still at the table, also those who had nothing. */
  includeEveryone: boolean;
  /** For `custom`: what staff set for each person; whoever is missing pays nothing. */
  customAmounts: Readonly<Record<string, number>> | null;
  /** Every payment of the session, voided ones included. */
  payments: readonly BillPaymentInput[];
}

/** An amount in the other currency: pounds where prices are in dollars, dollars otherwise. */
export interface BillSecondaryAmount {
  currency: Currency;
  minor: number;
}

/** One billable line of the bill, before and after its own discounts. */
export interface BillLine {
  itemId: string;
  grossMinor: number;
  discountMinor: number;
  /** What its sharers split. */
  netMinor: number;
}

/** One person's part of a line. */
export interface BillPersonLine {
  itemId: string;
  /** Their weight out of all weights; 1 of 1 when the line is theirs alone. */
  weight: number;
  totalWeight: number;
  /** Their part of the line's net amount. */
  amountMinor: number;
}

/**
 * `covered_by`: nothing left to pay, and all of it came from other people. Someone whose part is 0
 * is `paid`.
 */
export const BILL_PERSON_STATUSES = ['unpaid', 'partial', 'paid', 'covered_by'] as const;
export type BillPersonStatus = (typeof BILL_PERSON_STATUSES)[number];

/** One person's card: what they had, then their part of the bill, then what is paid of it. */
export interface BillPerson {
  participantId: string;
  items: BillPersonLine[];
  /** Their lines added up, after the lines' own discounts. */
  itemsMinor: number;
  /** Their own discounts and their part of the bill's. */
  discountMinor: number;
  /** `itemsMinor` less `discountMinor`. */
  subtotalMinor: number;
  serviceMinor: number;
  /** Inside the total when prices include tax, added to it otherwise. */
  taxMinor: number;
  /** What they had, with service and any added tax, however the table splits the bill. */
  ownTotalMinor: number;
  /** What they are asked to pay: `ownTotalMinor` by person, their part of the bill otherwise. */
  totalMinor: number;
  /** For display only: the authoritative amount is `totalMinor`. */
  secondary: BillSecondaryAmount | null;
  paidMinor: number;
  dueMinor: number;
  /** Paid above their part, when the bill went down after a payment: staff owe it back. */
  overpaidMinor: number;
  status: BillPersonStatus;
  /** Who paid for them, in join order; empty unless `covered_by`. */
  coveredByIds: string[];
}

export interface Bill {
  currency: Currency;
  taxInclusive: boolean;
  /** The split in force: by person while custom amounts do not add up to the bill. */
  splitMode: SplitMode;
  /**
   * What staff still have to share out of a custom split, below 0 when they shared out too much;
   * null for the other splits. Anything but 0 means the custom amounts are not in force.
   */
  customLeftMinor: number | null;
  /** Billable lines by ID, which is the order they were made in (UUIDv7). */
  lines: BillLine[];
  /** In join order: everyone still at the table, and anyone gone with a line, a part or a payment. */
  people: BillPerson[];
  itemsMinor: number;
  discountMinor: number;
  subtotalMinor: number;
  serviceMinor: number;
  taxMinor: number;
  totalMinor: number;
  secondary: BillSecondaryAmount | null;
  /**
   * The bill in the other currency less the people's parts in it (GO §7.2 step 10): each part is
   * rounded on its own, so they may not add up. Below 0 when the parts come to more.
   */
  secondaryRoundingDifferenceMinor: number | null;
  paidMinor: number;
  /** The people's dues added up: one person's overpayment never pays another's part. */
  dueMinor: number;
  overpaidMinor: number;
}

function sum(amounts: readonly number[]): number {
  const total = amounts.reduce((acc, amount) => acc + amount, 0);
  assertAmount(total, 'a total');
  return total;
}

/** The IDs of the rows, refusing the same one twice. */
function idsOf(rows: readonly { id: string }[], what: string): Set<string> {
  const ids = new Set(rows.map((row) => row.id));
  if (ids.size !== rows.length) throw new RangeError(`The same ${what} twice`);
  return ids;
}

/**
 * What a set of discounts takes off `amount`. Each is worked out from the amount before any of
 * them, so their order never matters, and together they never take off more than there is.
 */
function discountOn(amount: number, discounts: readonly BillDiscountInput[]): number {
  const off = discounts.map(({ type, value }) => {
    assertAmount(value, 'a discount');
    if (type === 'amount') return value;
    if (value > FULL_BPS) throw new RangeError(`Not a discount: ${String(value)} basis points`);
    return percentOf(amount, value);
  });
  return Math.min(amount, sum(off));
}

/** The discounts of one scope by their target, refusing a target the table does not have. */
function discountsByTarget(
  discounts: readonly BillDiscountInput[],
  scope: Exclude<DiscountScope, 'bill'>,
  targets: ReadonlySet<string>,
): Map<string, BillDiscountInput[]> {
  const byTarget = new Map<string, BillDiscountInput[]>();
  for (const discount of discounts) {
    if (discount.scope !== scope) continue;
    if (discount.targetId === null || !targets.has(discount.targetId)) {
      throw new RangeError(`A discount on an unknown ${scope}: ${String(discount.targetId)}`);
    }
    byTarget.set(discount.targetId, [...(byTarget.get(discount.targetId) ?? []), discount]);
  }
  return byTarget;
}

/** Who pays for a line and by which weights, in join order: its sharers, or its owner alone. */
function payersOf(
  line: Pick<BillLineInput, 'ownerId' | 'shares'>,
  order: readonly BillParticipantInput[],
): { participantId: string; weight: number }[] {
  const split = line.shares ?? [];
  const shares = split.length > 0 ? split : [{ participantId: line.ownerId, weight: 1 }];
  if (shares.some(({ weight }) => weight < 1)) throw new RangeError('A share needs a weight');
  const payers = order.flatMap(({ id }) => shares.filter((share) => share.participantId === id));
  if (payers.length !== shares.length) throw new RangeError('A line of someone not at the table');
  if (new Set(payers.map((payer) => payer.participantId)).size !== payers.length) {
    throw new RangeError('The same sharer twice');
  }
  return payers;
}

type PersonBeforeSplit = Pick<BillPerson, 'participantId' | 'items' | 'ownTotalMinor'> & {
  presence: Omit<BillParticipantInput, keyof JoinOrdered>;
};

/**
 * Who shares an equal split (GO §7.3): people still here who had something, or all of them. Once a
 * payment counts, coming and going changes nobody's part: whoever left after it stays in the
 * split, and whoever came after it is in it only with something of their own.
 */
function equalPayers(people: readonly PersonBeforeSplit[], everyone: boolean): Set<string> {
  const ordered = people.filter(({ items }) => items.length > 0);
  const asked = everyone
    ? people.filter(({ items, presence }) => items.length > 0 || !presence.joinedAfterPayment)
    : ordered;
  const here = asked.filter(
    ({ presence }) => presence.status === 'active' || presence.keepsPart === true,
  );
  // Everyone who ordered has left: the bill is still theirs, never nobody's.
  return new Set((here.length > 0 ? here : ordered).map(({ participantId }) => participantId));
}

/** The bill's total between the people, the way the table splits it (GO §7.3 and §7.4). */
function splitTotal<T extends PersonBeforeSplit>(
  { splitMode, includeEveryone, customAmounts }: BillInput,
  totalMinor: number,
  people: readonly T[],
): Pick<Bill, 'splitMode' | 'customLeftMinor'> & { parts: { row: T; part: number }[] } {
  if (splitMode === 'equal') {
    const payers = equalPayers(people, includeEveryone);
    const parts = allocate(totalMinor, people, (row) => (payers.has(row.participantId) ? 1 : 0));
    return { splitMode, customLeftMinor: null, parts };
  }
  const byPerson = people.map((row) => ({ row, part: row.ownTotalMinor }));
  if (splitMode === 'by_person') return { splitMode, customLeftMinor: null, parts: byPerson };

  const custom = new Map(Object.entries(customAmounts ?? {}));
  for (const [id, amount] of custom) {
    assertAmount(amount, 'a custom amount');
    if (!people.some(({ participantId }) => participantId === id)) {
      throw new RangeError(`A custom amount for someone not at the table: ${id}`);
    }
  }
  // Amounts that no longer add up (a dish or a discount came after them) are not in force: what
  // people are asked for must always come to the bill, so it goes by person until staff set them.
  const customLeftMinor = totalMinor - sum([...custom.values()]);
  if (customLeftMinor !== 0) return { splitMode: 'by_person', customLeftMinor, parts: byPerson };
  const parts = people.map((row) => ({ row, part: custom.get(row.participantId) ?? 0 }));
  return { splitMode, customLeftMinor, parts };
}

/** What counts of the payments: who each amount above 0 was for, and whose money it was. */
function paidParts(
  payments: readonly BillPaymentInput[],
  participantIds: ReadonlySet<string>,
): { participantId: string; payerId: string | null; amountMinor: number }[] {
  idsOf(payments, 'payment');
  return payments
    .filter(({ voided }) => !voided)
    .flatMap(({ payerId, allocations }) => {
      if (payerId !== null && !participantIds.has(payerId)) {
        throw new RangeError(`A payment by someone not at the table: ${payerId}`);
      }
      return allocations.map(({ participantId, amountMinor }) => {
        assertAmount(amountMinor, 'a payment');
        if (!participantIds.has(participantId)) {
          throw new RangeError(`A payment for someone not at the table: ${participantId}`);
        }
        return { participantId, payerId, amountMinor };
      });
    })
    .filter(({ amountMinor }) => amountMinor > 0);
}

/** What is paid of one person's part and by whom (GO §7.2 step 9). */
function settle(
  participantId: string,
  totalMinor: number,
  paid: ReturnType<typeof paidParts>,
  order: readonly { id: string }[],
): Pick<BillPerson, 'paidMinor' | 'dueMinor' | 'overpaidMinor' | 'status' | 'coveredByIds'> {
  const theirs = paid.filter((part) => part.participantId === participantId);
  const paidMinor = sum(theirs.map(({ amountMinor }) => amountMinor));
  const dueMinor = Math.max(0, totalMinor - paidMinor);
  const amounts = { paidMinor, dueMinor, overpaidMinor: Math.max(0, paidMinor - totalMinor) };
  if (dueMinor > 0) {
    return { ...amounts, status: paidMinor > 0 ? 'partial' : 'unpaid', coveredByIds: [] };
  }
  // A payment nobody is named on may be their own: only say "covered" when it surely was not.
  const covered =
    theirs.length > 0 &&
    theirs.every(({ payerId }) => payerId !== null && payerId !== participantId);
  if (!covered) return { ...amounts, status: 'paid', coveredByIds: [] };
  const coveredByIds = order
    .map(({ id }) => id)
    .filter((id) => theirs.some(({ payerId }) => payerId === id));
  return { ...amounts, status: 'covered_by', coveredByIds };
}

/**
 * The bill: discounts, then service, then tax, each split with the largest remainder method
 * (`allocate`), so the people's subtotals, service, tax and totals add up exactly to the bill's;
 * then the table's split and what is paid. The order of anything passed in changes nothing.
 *
 * Refuses, with a `RangeError`, what no valid session holds (an amount that is not whole or is
 * below 0, a line, a share or a payment of someone unknown, the same ID twice) rather than guess
 * at money.
 */
export function computeBill(input: BillInput): Bill {
  const participantIds = idsOf(input.participants, 'person');
  const lineIds = idsOf(input.items, 'line');
  const itemDiscounts = discountsByTarget(input.discounts, 'item', lineIds);
  const personDiscounts = discountsByTarget(input.discounts, 'participant', participantIds);
  const order = byJoinOrder(input.participants);

  // Steps 1 to 3: billable lines, their own discounts, each payer's part.
  const lines: BillLine[] = [];
  const parts: { participantId: string; line: BillPersonLine }[] = [];
  const billable = input.items
    .filter((line) => isBillableLine(line.status))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const { id: itemId, lineTotalMinor: grossMinor, ...line } of billable) {
    assertAmount(grossMinor, 'a line total');
    const discountMinor = discountOn(grossMinor, itemDiscounts.get(itemId) ?? []);
    const netMinor = grossMinor - discountMinor;
    lines.push({ itemId, grossMinor, discountMinor, netMinor });

    const payers = payersOf(line, order);
    const totalWeight = sum(payers.map(({ weight }) => weight));
    for (const { row, part } of allocate(netMinor, payers, ({ weight }) => weight)) {
      const { participantId, weight } = row;
      parts.push({ participantId, line: { itemId, weight, totalWeight, amountMinor: part } });
    }
  }

  // Steps 4 and 5: people's own discounts, then the bill's.
  const discounted = order.map(({ id: participantId, ...presence }) => {
    const items = parts.filter((part) => part.participantId === participantId).map((p) => p.line);
    const itemsMinor = sum(items.map((item) => item.amountMinor));
    const own = discountOn(itemsMinor, personDiscounts.get(participantId) ?? []);
    return { participantId, presence, items, itemsMinor, beforeBill: itemsMinor - own };
  });
  const billDiscount = discountOn(
    sum(discounted.map(({ beforeBill }) => beforeBill)),
    input.discounts.filter(({ scope }) => scope === 'bill'),
  );
  const subtotals = allocate(billDiscount, discounted, ({ beforeBill }) => beforeBill).map(
    ({ row: { beforeBill, ...person }, part }) => ({ ...person, subtotalMinor: beforeBill - part }),
  );
  const subtotalMinor = sum(subtotals.map((person) => person.subtotalMinor));

  // Step 6: service.
  const serviceMinor = percentOf(subtotalMinor, input.serviceBps);
  const served = allocate(serviceMinor, subtotals, (person) => person.subtotalMinor).map(
    ({ row, part }) => ({ ...row, serviceMinor: part }),
  );

  // Step 7: tax, split by what each person is taxed on.
  const taxBase = (person: { subtotalMinor: number; serviceMinor: number }): number =>
    person.subtotalMinor + (input.taxAppliesToService ? person.serviceMinor : 0);
  const taxOn = input.taxInclusive ? includedTax : percentOf;
  const taxMinor = taxOn(sum(served.map(taxBase)), input.taxBps);
  const taxed = allocate(taxMinor, served, taxBase);

  // Step 8: what each person had in all, then the way the table splits the bill.
  const withOwnTotals = taxed.map(({ row: person, part }) => ({
    ...person,
    taxMinor: part,
    ownTotalMinor: person.subtotalMinor + person.serviceMinor + (input.taxInclusive ? 0 : part),
  }));
  const totalMinor = subtotalMinor + serviceMinor + (input.taxInclusive ? 0 : taxMinor);
  const split = splitTotal(input, totalMinor, withOwnTotals);

  // Steps 9 and 10: what is paid, and the other currency.
  const inOther = (minor: number): BillSecondaryAmount | null =>
    input.secondary &&
    secondaryAmount(
      minor,
      { base: input.currency, showSecondary: true, rounding: input.secondary },
      input.secondary.rate,
    );
  const paid = paidParts(input.payments, participantIds);
  const people = split.parts
    .map(({ row: { presence, ...person }, part }) => {
      const card: BillPerson = {
        ...person,
        discountMinor: person.itemsMinor - person.subtotalMinor,
        totalMinor: part,
        secondary: inOther(part),
        ...settle(person.participantId, part, paid, order),
      };
      return { presence, card };
    })
    // Someone gone has a card only when the bill or a payment names them (E3).
    .filter(
      ({ presence, card }) =>
        presence.status === 'active' ||
        card.items.length > 0 ||
        card.totalMinor > 0 ||
        card.paidMinor > 0,
    )
    .map(({ card }) => card);

  const itemsMinor = sum(people.map((person) => person.itemsMinor));
  const secondary = inOther(totalMinor);
  return {
    currency: input.currency,
    taxInclusive: input.taxInclusive,
    splitMode: split.splitMode,
    customLeftMinor: split.customLeftMinor,
    lines,
    people,
    itemsMinor,
    discountMinor: itemsMinor - subtotalMinor,
    subtotalMinor,
    serviceMinor,
    taxMinor,
    totalMinor,
    secondary,
    secondaryRoundingDifferenceMinor:
      secondary && secondary.minor - sum(people.map((person) => person.secondary?.minor ?? 0)),
    paidMinor: sum(people.map((person) => person.paidMinor)),
    dueMinor: sum(people.map((person) => person.dueMinor)),
    overpaidMinor: sum(people.map((person) => person.overpaidMinor)),
  };
}
