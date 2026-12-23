import {
  type Currency,
  type DiscountScope,
  type DiscountType,
  type ParticipantStatus,
  type SessionItemStatus,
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
 * A table's bill, by person (P5-T01.a, ADR-069; GROUP_ORDERING §7.1 and §7.2). One pure function:
 * the API's answer is the one that counts, and a phone or tablet runs the same code for an instant
 * preview. Whole minor units only, and every person's part adds up exactly to the bill. Equal and
 * custom splits, payments and who is covered by whom come with P5-T01.b.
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
  totalMinor: number;
  /** For display only: the authoritative amount is `totalMinor`. */
  secondary: BillSecondaryAmount | null;
}

export interface Bill {
  currency: Currency;
  taxInclusive: boolean;
  /** Billable lines by ID, which is the order they were made in (UUIDv7). */
  lines: BillLine[];
  /** In join order: everyone still at the table, and anyone else with a line on the bill. */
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

/**
 * The bill by person: discounts, then service, then tax, each split with the largest remainder
 * method (`allocate`), so the people's subtotals, service, tax and totals add up exactly to the
 * bill's. The order of anything passed in changes nothing.
 *
 * Refuses, with a `RangeError`, what no valid session holds (an amount that is not whole or is
 * below 0, a line or a share of someone unknown, the same ID twice) rather than guess at money.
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

  // Someone gone with nothing on the bill has no card; anyone who still owes keeps theirs (E3).
  const people = order
    .map(({ id, status }) => ({
      participantId: id,
      status,
      items: parts.filter((part) => part.participantId === id).map((part) => part.line),
    }))
    .filter(({ status, items }) => status === 'active' || items.length > 0);

  // Steps 4 and 5: people's own discounts, then the bill's.
  const discounted = people.map(({ participantId, items }) => {
    const itemsMinor = sum(items.map((item) => item.amountMinor));
    const own = discountOn(itemsMinor, personDiscounts.get(participantId) ?? []);
    return { participantId, items, itemsMinor, beforeBill: itemsMinor - own };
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

  // Steps 8 and 10: totals, and the other currency.
  const inOther = (minor: number): BillSecondaryAmount | null =>
    input.secondary &&
    secondaryAmount(
      minor,
      { base: input.currency, showSecondary: true, rounding: input.secondary },
      input.secondary.rate,
    );
  const withTotals = taxed.map(({ row: person, part }): BillPerson => {
    const totalMinor = person.subtotalMinor + person.serviceMinor + (input.taxInclusive ? 0 : part);
    return {
      ...person,
      discountMinor: person.itemsMinor - person.subtotalMinor,
      taxMinor: part,
      totalMinor,
      secondary: inOther(totalMinor),
    };
  });
  const itemsMinor = sum(withTotals.map((person) => person.itemsMinor));
  const totalMinor = subtotalMinor + serviceMinor + (input.taxInclusive ? 0 : taxMinor);
  const secondary = inOther(totalMinor);
  return {
    currency: input.currency,
    taxInclusive: input.taxInclusive,
    lines,
    people: withTotals,
    itemsMinor,
    discountMinor: itemsMinor - subtotalMinor,
    subtotalMinor,
    serviceMinor,
    taxMinor,
    totalMinor,
    secondary,
    secondaryRoundingDifferenceMinor:
      secondary && secondary.minor - sum(withTotals.map((person) => person.secondary?.minor ?? 0)),
  };
}
