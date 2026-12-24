import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { LBP_ROUNDING_MODES, LBP_ROUNDING_STEPS } from '../dto/restaurants.js';
import { SESSION_ITEM_STATUSES } from '../enums.js';
import { lbpToUsd, toSecondary } from '../money/exchange.js';
import { allocate } from './allocate.js';
import {
  type Bill,
  type BillDiscountInput,
  type BillInput,
  type BillLineInput,
  type BillParticipantInput,
  type BillPaymentInput,
  computeBill,
  isBillableLine,
} from './compute-bill.js';

const NUM_RUNS = 1_000;

function person(id: string, minute: number, status: BillParticipantInput['status'] = 'active') {
  const joinedAt = new Date(Date.UTC(2026, 11, 24, 18, minute)).toISOString();
  return { id, joinedAt, status };
}

function line(
  id: string,
  ownerId: string,
  lineTotalMinor: number,
  sharers: readonly string[] = [],
): BillLineInput {
  const shares = sharers.map((participantId) => ({ participantId, weight: 1 }));
  return { id, ownerId, lineTotalMinor, status: 'accepted', shares };
}

/** GROUP_ORDERING §7.5: the table every reader of the spec can check by hand. */
const EXAMPLE: BillInput = {
  currency: 'USD',
  participants: [person('rami', 0), person('nour', 1), person('karim', 2)],
  items: [
    line('1-taouk', 'rami', 1_200),
    line('2-fattoush', 'nour', 650),
    line('3-lemonade', 'nour', 800),
    line('4-grill', 'karim', 1_800),
    line('5-hummus', 'rami', 500, ['rami', 'nour', 'karim']),
  ],
  discounts: [],
  serviceBps: 1_000,
  taxBps: 1_100,
  taxInclusive: true,
  taxAppliesToService: true,
  secondary: { rate: 89_500, step: 5_000, mode: 'nearest' },
  splitMode: 'by_person',
  includeEveryone: false,
  customAmounts: null,
  payments: [],
};

const ALL = ['rami', 'nour', 'karim'];

function of(bill: Bill, id: string) {
  const found = bill.people.find((entry) => entry.participantId === id);
  if (!found) throw new Error(`${id} is not on the bill`);
  return found;
}

function totals(bill: Bill): Record<string, number> {
  return Object.fromEntries(bill.people.map((entry) => [entry.participantId, entry.totalMinor]));
}

describe('the worked example (GO §7.5)', () => {
  const bill = computeBill(EXAMPLE);

  it('gives each person their total, to the cent', () => {
    expect(totals(bill)).toEqual({ rami: 1_504, nour: 1_779, karim: 2_162 });
    expect(bill.people.map((entry) => entry.subtotalMinor)).toEqual([1_367, 1_617, 1_966]);
    expect(bill.people.map((entry) => entry.serviceMinor)).toEqual([137, 162, 196]);
  });

  it('adds up to the bill, with the VAT shown and not added', () => {
    expect(bill).toMatchObject({
      itemsMinor: 4_950,
      discountMinor: 0,
      subtotalMinor: 4_950,
      serviceMinor: 495,
      taxMinor: 540,
      totalMinor: 5_445,
    });
    // Split by what each is taxed on: 149.16, 176.43 and 214.41, the spare cent to the .43.
    expect(bill.people.map((entry) => entry.taxMinor)).toEqual([149, 177, 214]);
  });

  it('shows pounds for each and for the bill, and what rounding leaves between them', () => {
    expect(bill.people.map((entry) => entry.secondary)).toEqual([
      { currency: 'LBP', minor: 1_345_000 },
      { currency: 'LBP', minor: 1_590_000 },
      { currency: 'LBP', minor: 1_935_000 },
    ]);
    expect(bill.secondary).toEqual({ currency: 'LBP', minor: 4_875_000 });
    expect(bill.secondaryRoundingDifferenceMinor).toBe(5_000);
  });

  it('lists each person’s lines with their exact part of the shared dish', () => {
    expect(of(bill, 'rami').items).toEqual([
      { itemId: '1-taouk', weight: 1, totalWeight: 1, amountMinor: 1_200 },
      { itemId: '5-hummus', weight: 1, totalWeight: 3, amountMinor: 167 },
    ]);
    expect(of(bill, 'karim').items.at(-1)).toEqual({
      itemId: '5-hummus',
      weight: 1,
      totalWeight: 3,
      amountMinor: 166,
    });
  });
});

describe('which lines and people are on the bill', () => {
  it('counts only what the restaurant took on', () => {
    expect(SESSION_ITEM_STATUSES.filter(isBillableLine)).toEqual([
      'accepted',
      'preparing',
      'ready',
      'served',
    ]);
    for (const status of SESSION_ITEM_STATUSES) {
      const bill = computeBill({
        ...EXAMPLE,
        items: [{ id: 'a', ownerId: 'rami', lineTotalMinor: 1_000, status }],
      });
      expect(bill.subtotalMinor).toBe(isBillableLine(status) ? 1_000 : 0);
    }
  });

  it('splits by weights when portions are not equal', () => {
    const bill = computeBill({
      ...EXAMPLE,
      items: [
        {
          id: 'a',
          ownerId: 'rami',
          lineTotalMinor: 1_000,
          status: 'served',
          shares: [
            { participantId: 'nour', weight: 1 },
            { participantId: 'rami', weight: 2 },
          ],
        },
      ],
    });
    expect(of(bill, 'rami').subtotalMinor).toBe(667);
    expect(of(bill, 'nour').subtotalMinor).toBe(333);
  });

  it('keeps someone who left with a dish, and drops who is gone with none (E3)', () => {
    const bill = computeBill({
      ...EXAMPLE,
      participants: [
        person('rami', 0, 'left'),
        person('nour', 1),
        person('karim', 2),
        person('maya', 3, 'removed'),
        person('omar', 4, 'pending_approval'),
        person('teta', 5),
      ],
    });
    expect(totals(bill)).toEqual({ rami: 1_504, nour: 1_779, karim: 2_162, teta: 0 });
  });

  it('leaves everyone’s amounts alone when free bread is added (E17)', () => {
    const bread = line('6-bread', 'karim', 0, ['rami', 'nour', 'karim']);
    const bill = computeBill({ ...EXAMPLE, items: [...EXAMPLE.items, bread] });
    expect(totals(bill)).toEqual({ rami: 1_504, nour: 1_779, karim: 2_162 });
    expect(of(bill, 'nour').items.at(-1)).toEqual({
      itemId: '6-bread',
      weight: 1,
      totalWeight: 3,
      amountMinor: 0,
    });
  });

  it('is all zeros at a table with nothing on its bill', () => {
    const bill = computeBill({ ...EXAMPLE, items: [], discounts: [discount('bill', null, 500)] });
    expect(bill).toMatchObject({ lines: [], subtotalMinor: 0, serviceMinor: 0, totalMinor: 0 });
    expect(bill.people.map((entry) => entry.totalMinor)).toEqual([0, 0, 0]);
    expect(bill.secondary).toEqual({ currency: 'LBP', minor: 0 });
    expect(computeBill({ ...EXAMPLE, items: [], participants: [] }).people).toEqual([]);
  });
});

function discount(
  scope: BillDiscountInput['scope'],
  targetId: string | null,
  value: number,
  type: BillDiscountInput['type'] = 'amount',
): BillDiscountInput {
  return { scope, targetId, type, value };
}

describe('discounts', () => {
  const plain: BillInput = { ...EXAMPLE, serviceBps: 0, taxBps: 0 };
  const withDiscounts = (...discounts: BillDiscountInput[]) => computeBill({ ...plain, discounts });

  it('takes a line’s discount off before the line is split', () => {
    const bill = withDiscounts(discount('item', '5-hummus', 5_000, 'percent'));
    expect(bill.lines.at(-1)).toEqual({
      itemId: '5-hummus',
      grossMinor: 500,
      discountMinor: 250,
      netMinor: 250,
    });
    // 250 between three: 84, 83, 83.
    expect(bill.people.map((entry) => entry.itemsMinor)).toEqual([1_284, 1_533, 1_883]);
    expect(bill).toMatchObject({ itemsMinor: 4_700, discountMinor: 0, totalMinor: 4_700 });
  });

  it('takes a person’s discount off that person alone', () => {
    const bill = withDiscounts(discount('participant', 'karim', 1_000, 'percent'));
    expect(of(bill, 'karim')).toMatchObject({
      itemsMinor: 1_966,
      discountMinor: 197,
      subtotalMinor: 1_769,
    });
    expect(of(bill, 'rami').subtotalMinor).toBe(1_367);
    expect(bill.discountMinor).toBe(197);
  });

  it('spreads the bill’s discount by what each person has, exactly', () => {
    const bill = withDiscounts(discount('bill', null, 1_000));
    // Exact parts of 1000: 276.16, 326.67, 397.17.
    expect(bill.people.map((entry) => entry.discountMinor)).toEqual([276, 327, 397]);
    expect(bill.totalMinor).toBe(3_950);
  });

  it('works them out in their order: line, person, bill', () => {
    const bill = withDiscounts(
      discount('bill', null, 5_000, 'percent'),
      discount('participant', 'rami', 200),
      discount('item', '1-taouk', 1_000),
    );
    // Rami: 1200 − 1000 + 167 − 200 = 167; the bill before its own half: 167 + 1617 + 1966.
    expect(bill.subtotalMinor).toBe(1_875);
    expect(of(bill, 'rami')).toMatchObject({ itemsMinor: 367, discountMinor: 284 });
  });

  it('never takes off more than there is', () => {
    const bill = withDiscounts(
      discount('item', '1-taouk', 99_999),
      discount('participant', 'nour', 7_000, 'percent'),
      discount('participant', 'nour', 7_000, 'percent'),
    );
    expect(bill.lines[0]).toMatchObject({ discountMinor: 1_200, netMinor: 0 });
    expect(of(bill, 'nour').subtotalMinor).toBe(0);
    expect(withDiscounts(discount('bill', null, 99_999)).totalMinor).toBe(0);
  });

  it('ignores a discount on a dish that was voided since', () => {
    const items = plain.items.map((item) =>
      item.id === '4-grill' ? { ...item, status: 'voided' as const } : item,
    );
    const bill = computeBill({ ...plain, items, discounts: [discount('item', '4-grill', 500)] });
    expect(bill.itemsMinor).toBe(3_150);
  });
});

describe('service and tax', () => {
  it('adds tax to prices that do not hold it', () => {
    const bill = computeBill({ ...EXAMPLE, taxInclusive: false });
    // 11 % of 5445 is 598.95.
    expect(bill).toMatchObject({ taxMinor: 599, totalMinor: 6_044 });
    expect(bill.people.map((entry) => entry.totalMinor)).toEqual([1_669, 1_975, 2_400]);
  });

  it('leaves service out of the tax when the restaurant says so', () => {
    const added = computeBill({ ...EXAMPLE, taxInclusive: false, taxAppliesToService: false });
    // 11 % of 4950 is 544.5, a half going up.
    expect(added).toMatchObject({ taxMinor: 545, totalMinor: 5_990 });
    const included = computeBill({ ...EXAMPLE, taxAppliesToService: false });
    expect(included).toMatchObject({ taxMinor: 491, totalMinor: 5_445 });
  });

  it('is the dishes alone with no service and no tax', () => {
    const bill = computeBill({ ...EXAMPLE, serviceBps: 0, taxBps: 0, taxInclusive: false });
    expect(bill).toMatchObject({ serviceMinor: 0, taxMinor: 0, totalMinor: 4_950 });
  });
});

describe('the other currency', () => {
  it('shows dollars to the cent for a restaurant that prices in pounds (E18)', () => {
    const bill = computeBill({
      ...EXAMPLE,
      currency: 'LBP',
      items: [line('1', 'rami', 1_000_000), line('2', 'nour', 580_000, ['rami', 'nour', 'karim'])],
      serviceBps: 0,
    });
    expect(totals(bill)).toEqual({ rami: 1_193_334, nour: 193_333, karim: 193_333 });
    expect(bill.people.map((entry) => entry.secondary)).toEqual([
      { currency: 'USD', minor: 1_333 },
      { currency: 'USD', minor: 216 },
      { currency: 'USD', minor: 216 },
    ]);
    expect(bill.secondary).toEqual({ currency: 'USD', minor: 1_765 });
    expect(bill.secondaryRoundingDifferenceMinor).toBe(0);
  });

  it('says when the parts come to more than the bill, rounding up', () => {
    const bill = computeBill({
      ...EXAMPLE,
      secondary: { rate: 89_500, step: 10_000, mode: 'up' },
    });
    // 1,350,000 + 1,600,000 + 1,940,000 against 4,880,000.
    expect(bill.secondary).toEqual({ currency: 'LBP', minor: 4_880_000 });
    expect(bill.secondaryRoundingDifferenceMinor).toBe(-10_000);
  });

  it('shows none when the restaurant hides it or has no rate', () => {
    const bill = computeBill({ ...EXAMPLE, secondary: null });
    expect(bill.secondary).toBeNull();
    expect(bill.secondaryRoundingDifferenceMinor).toBeNull();
    expect(bill.people.every((entry) => entry.secondary === null)).toBe(true);
  });
});

describe('the equal split (GO §7.3)', () => {
  const equal: BillInput = { ...EXAMPLE, splitMode: 'equal' };

  it('asks everyone for the same amount in the worked example', () => {
    const bill = computeBill(equal);
    expect(bill).toMatchObject({ splitMode: 'equal', customLeftMinor: null, totalMinor: 5_445 });
    expect(totals(bill)).toEqual({ rami: 1_815, nour: 1_815, karim: 1_815 });
    // $18.15 is 1,624,425 LBP; three times 1,625,000 against 4,875,000.
    expect(of(bill, 'rami').secondary).toEqual({ currency: 'LBP', minor: 1_625_000 });
    expect(bill.secondaryRoundingDifferenceMinor).toBe(0);
  });

  it('still says what each person had', () => {
    const [mine, byPerson] = [computeBill(equal), computeBill(EXAMPLE)];
    expect(mine.people.map((entry) => entry.ownTotalMinor)).toEqual([1_504, 1_779, 2_162]);
    expect(mine.people.map((entry) => entry.items)).toEqual(
      byPerson.people.map((entry) => entry.items),
    );
  });

  it('gives the cents left over to who joined first', () => {
    const bill = computeBill({ ...equal, serviceBps: 0, items: [line('1', 'karim', 500, ALL)] });
    expect(totals(bill)).toEqual({ rami: 167, nour: 167, karim: 166 });
  });

  it('leaves out who had nothing, unless the table includes everyone', () => {
    const participants = [...EXAMPLE.participants, person('maya', 3)];
    expect(totals(computeBill({ ...equal, participants }))).toEqual({
      rami: 1_815,
      nour: 1_815,
      karim: 1_815,
      maya: 0,
    });
    // 5445 between four: 1361.25 each.
    expect(totals(computeBill({ ...equal, participants, includeEveryone: true }))).toEqual({
      rami: 1_362,
      nour: 1_361,
      karim: 1_361,
      maya: 1_361,
    });
  });

  it('is between the people still here, or those who ordered when all of them left', () => {
    const [rami, nour, karim] = EXAMPLE.participants.map((entry) => ({
      ...entry,
      status: 'left' as const,
    }));
    if (!rami || !nour || !karim) throw new Error('the example has three people');
    const here = { ...nour, status: 'active' as const };
    const one = computeBill({ ...equal, participants: [rami, here, karim] });
    expect(totals(one)).toEqual({ rami: 0, nour: 5_445, karim: 0 });
    // Maya is still here with nothing: the bill stays with the people who ordered.
    const none = computeBill({ ...equal, participants: [rami, nour, karim, person('maya', 3)] });
    expect(totals(none)).toEqual({ rami: 1_815, nour: 1_815, karim: 1_815, maya: 0 });
  });

  it('stays as it is once a payment counts, whoever leaves or comes (P5-T03.a, ADR-072)', () => {
    const [rami, nour, karim] = EXAMPLE.participants;
    if (!rami || !nour || !karim) throw new Error('the example has three people');
    const gone = { ...karim, status: 'left' as const };
    // Before any payment, a third leaving means two parts.
    expect(totals(computeBill({ ...equal, participants: [rami, nour, gone] }))).toEqual({
      rami: 2_723,
      nour: 2_722,
      karim: 0,
    });
    const after = [rami, nour, { ...gone, keepsPart: true }];
    expect(totals(computeBill({ ...equal, participants: after }))).toEqual({
      rami: 1_815,
      nour: 1_815,
      karim: 1_815,
    });
    // Someone new with nothing is in no split, also one that includes everyone; with a dish they are.
    const maya = { ...person('maya', 3), joinedAfterPayment: true };
    const newcomer = { ...equal, participants: [...after, maya], includeEveryone: true };
    expect(totals(computeBill(newcomer))).toEqual({
      rami: 1_815,
      nour: 1_815,
      karim: 1_815,
      maya: 0,
    });
    const items = [...EXAMPLE.items, line('6-cola', 'maya', 0)];
    expect(totals(computeBill({ ...newcomer, items })).maya).toBe(1_361);
  });

  it('is all zeros at a table with nothing on its bill', () => {
    expect(totals(computeBill({ ...equal, items: [] }))).toEqual({ rami: 0, nour: 0, karim: 0 });
  });
});

describe('the custom split (GO §7.4)', () => {
  const custom = (customAmounts: BillInput['customAmounts']) =>
    computeBill({ ...EXAMPLE, splitMode: 'custom', customAmounts });

  it('asks each person for what staff set, once it adds up to the bill', () => {
    const bill = custom({ rami: 4_000, karim: 1_445 });
    expect(bill).toMatchObject({ splitMode: 'custom', customLeftMinor: 0, totalMinor: 5_445 });
    expect(totals(bill)).toEqual({ rami: 4_000, nour: 0, karim: 1_445 });
    expect(of(bill, 'nour').ownTotalMinor).toBe(1_779);
  });

  const notAddingUp: [BillInput['customAmounts'], number][] = [
    [{ rami: 4_000 }, 1_445],
    [{ rami: 4_000, nour: 1_446 }, -1],
    [{}, 5_445],
    [null, 5_445],
  ];
  it.each(notAddingUp)(
    'goes by person while the amounts do not add up: %j leaves %i',
    (amounts, left) => {
      const bill = custom(amounts);
      expect(bill).toMatchObject({ splitMode: 'by_person', customLeftMinor: left });
      expect(totals(bill)).toEqual({ rami: 1_504, nour: 1_779, karim: 2_162 });
    },
  );

  it('keeps a card for someone gone whom staff set an amount for', () => {
    const participants = [...EXAMPLE.participants, person('maya', 3, 'left')];
    const customAmounts = { maya: 5_445 };
    const bill = computeBill({ ...EXAMPLE, participants, splitMode: 'custom', customAmounts });
    expect(totals(bill)).toEqual({ rami: 0, nour: 0, karim: 0, maya: 5_445 });
    expect(
      of(computeBill({ ...EXAMPLE, participants, payments: [pay('maya', { maya: 1 })] }), 'maya'),
    ).toMatchObject({ totalMinor: 0, paidMinor: 1, overpaidMinor: 1 });
  });
});

/** A payment by `payerId` for the people named, in cents. */
function pay(
  payerId: string | null,
  amounts: Record<string, number>,
  id = 'pay-1',
): BillPaymentInput {
  const allocations = Object.entries(amounts).map(([participantId, amountMinor]) => ({
    participantId,
    amountMinor,
  }));
  return { id, payerId, allocations, voided: false };
}

describe('payments (GO §7.2 step 9)', () => {
  const paidWith = (...payments: BillPaymentInput[]) => computeBill({ ...EXAMPLE, payments });
  const statuses = (bill: Bill) => bill.people.map((entry) => entry.status);

  it('is all due before anyone pays', () => {
    const bill = computeBill(EXAMPLE);
    expect(bill).toMatchObject({ paidMinor: 0, dueMinor: 5_445, overpaidMinor: 0 });
    expect(statuses(bill)).toEqual(['unpaid', 'unpaid', 'unpaid']);
  });

  it('covers Nour when Rami pays for both (GO §7.5)', () => {
    const bill = paidWith(pay('rami', { rami: 1_504, nour: 1_779 }));
    expect(bill).toMatchObject({ paidMinor: 3_283, dueMinor: 2_162 });
    expect(of(bill, 'rami')).toMatchObject({ status: 'paid', dueMinor: 0, coveredByIds: [] });
    expect(of(bill, 'nour')).toMatchObject({
      status: 'covered_by',
      paidMinor: 1_779,
      dueMinor: 0,
      coveredByIds: ['rami'],
    });
    expect(of(bill, 'karim')).toMatchObject({ status: 'unpaid', dueMinor: 2_162 });
  });

  it('is partly paid until the last cent, whoever paid', () => {
    const bill = paidWith(pay('rami', { nour: 1_778 }));
    expect(of(bill, 'nour')).toMatchObject({ status: 'partial', dueMinor: 1, coveredByIds: [] });
  });

  it('names everyone who covered someone, in join order', () => {
    const bill = paidWith(
      pay('karim', { nour: 779 }, 'pay-1'),
      pay('rami', { nour: 1_000 }, 'pay-2'),
    );
    expect(of(bill, 'nour')).toMatchObject({
      status: 'covered_by',
      coveredByIds: ['rami', 'karim'],
    });
  });

  it('says paid, not covered, when they paid some of it or nobody is named', () => {
    const some = paidWith(pay('rami', { nour: 1_000 }), pay('nour', { nour: 779 }, 'pay-2'));
    expect(of(some, 'nour')).toMatchObject({ status: 'paid', coveredByIds: [] });
    expect(of(paidWith(pay(null, { nour: 1_779 })), 'nour').status).toBe('paid');
    // An amount of 0 pays for nothing, so Nour is still covered by Rami alone.
    const zero = paidWith(pay('rami', { nour: 1_779 }), pay('nour', { nour: 0 }, 'pay-2'));
    expect(of(zero, 'nour').status).toBe('covered_by');
  });

  it('forgets a voided payment', () => {
    const payment = pay('rami', { rami: 1_504, nour: 1_779 });
    expect(paidWith({ ...payment, voided: true })).toEqual(computeBill(EXAMPLE));
  });

  it('is due again when a dish comes after the payment (E9)', () => {
    const items = [...EXAMPLE.items, line('6-knefeh', 'rami', 700)];
    const bill = computeBill({ ...EXAMPLE, items, payments: [pay('rami', { rami: 1_504 })] });
    expect(of(bill, 'rami')).toMatchObject({ status: 'partial', totalMinor: 2_274, dueMinor: 770 });
  });

  it('shows what is owed back when the bill goes down, and never lends it to another', () => {
    const items = EXAMPLE.items.filter(({ id }) => id !== '1-taouk');
    const bill = computeBill({ ...EXAMPLE, items, payments: [pay('rami', { rami: 1_504 })] });
    // Rami's part is now a third of the hummus and its service: 167 + 17.
    expect(of(bill, 'rami')).toMatchObject({ totalMinor: 184, dueMinor: 0, overpaidMinor: 1_320 });
    expect(bill).toMatchObject({ totalMinor: 4_125, paidMinor: 1_504, overpaidMinor: 1_320 });
    expect(bill.dueMinor).toBe(3_941);
  });

  it('pays what the table’s split asks for', () => {
    const payments = [pay('rami', { rami: 1_815 })];
    const bill = computeBill({ ...EXAMPLE, splitMode: 'equal', payments });
    expect(of(bill, 'rami')).toMatchObject({ status: 'paid', overpaidMinor: 0 });
    expect(bill.dueMinor).toBe(3_630);
  });

  it('has nothing to ask of someone who had nothing', () => {
    const participants = [...EXAMPLE.participants, person('maya', 3)];
    expect(of(computeBill({ ...EXAMPLE, participants }), 'maya')).toMatchObject({
      status: 'paid',
      paidMinor: 0,
      dueMinor: 0,
    });
  });
});

describe('what no valid session holds is refused, never guessed at', () => {
  const [taouk] = EXAMPLE.items;
  const [rami] = EXAMPLE.participants;
  const cases: [string, Partial<BillInput>][] = [
    ['a line of someone unknown', { items: [line('a', 'ghost', 100)] }],
    ['a share of someone unknown', { items: [line('a', 'rami', 100, ['rami', 'ghost'])] }],
    ['the same sharer twice', { items: [line('a', 'rami', 100, ['rami', 'rami'])] }],
    ['the same line twice', { items: taouk ? [taouk, taouk] : [] }],
    ['the same person twice', { participants: rami ? [rami, rami] : [] }],
    ['part of a cent', { items: [line('a', 'rami', 10.5)] }],
    ['a line below 0', { items: [line('a', 'rami', -100)] }],
    [
      'a weight of 0',
      {
        items: [{ ...line('a', 'rami', 100), shares: [{ participantId: 'rami', weight: 0 }] }],
      },
    ],
    ['a discount below 0', { discounts: [discount('bill', null, -1)] }],
    ['a discount above 100 %', { discounts: [discount('bill', null, 10_001, 'percent')] }],
    ['a discount on an unknown line', { discounts: [discount('item', 'ghost', 1)] }],
    ['a discount on nobody', { discounts: [discount('participant', null, 1)] }],
    ['a service charge below 0', { serviceBps: -1 }],
    ['a payment for someone unknown', { payments: [pay('rami', { ghost: 1 })] }],
    ['a payment by someone unknown', { payments: [pay('ghost', { rami: 1 })] }],
    ['a payment below 0', { payments: [pay('rami', { rami: -1 })] }],
    ['part of a cent paid', { payments: [pay('rami', { rami: 0.5 })] }],
    ['the same payment twice', { payments: [pay('rami', { rami: 1 }), pay('rami', { nour: 1 })] }],
    ['a custom amount for someone unknown', { splitMode: 'custom', customAmounts: { ghost: 1 } }],
    ['a custom amount below 0', { splitMode: 'custom', customAmounts: { rami: -1, nour: 5_446 } }],
  ];
  it.each(cases)('%s', (_name, change) => {
    expect(() => computeBill({ ...EXAMPLE, ...change })).toThrow(RangeError);
  });
});

/** Any table: 1–20 people, 0–60 lines, any shares, discounts, service 0–20 % and VAT either way. */
const anyTable: fc.Arbitrary<BillInput> = fc
  .record({
    currency: fc.constantFrom('USD' as const, 'LBP' as const),
    people: fc.array(
      fc.record({
        minute: fc.nat({ max: 5 }),
        status: fc.constantFrom('active' as const, 'active' as const, 'left' as const),
      }),
      { minLength: 1, maxLength: 20 },
    ),
    lines: fc.array(
      fc.record({
        owner: fc.nat({ max: 19 }),
        total: fc.oneof(fc.constant(0), fc.nat({ max: 20_000 }), fc.nat({ max: 2_000_000_000 })),
        status: fc.constantFrom(...SESSION_ITEM_STATUSES),
        weights: fc.array(fc.nat({ max: 20 }), { maxLength: 20 }),
      }),
      { maxLength: 60 },
    ),
    discounts: fc.array(
      fc.record({
        scope: fc.constantFrom('item' as const, 'participant' as const, 'bill' as const),
        target: fc.nat({ max: 59 }),
        cut: fc.oneof(
          fc.record({ type: fc.constant('percent' as const), value: fc.nat({ max: 10_000 }) }),
          fc.record({ type: fc.constant('amount' as const), value: fc.nat({ max: 30_000 }) }),
        ),
      }),
      { maxLength: 6 },
    ),
    serviceBps: fc.nat({ max: 2_000 }),
    taxBps: fc.nat({ max: 3_000 }),
    taxInclusive: fc.boolean(),
    taxAppliesToService: fc.boolean(),
    secondary: fc.record({
      rate: fc.integer({ min: 1_000, max: 200_000 }),
      step: fc.constantFrom(...LBP_ROUNDING_STEPS),
      mode: fc.constantFrom(...LBP_ROUNDING_MODES),
    }),
  })
  .map(({ people, lines, discounts, ...settings }) => ({
    ...settings,
    splitMode: 'by_person' as const,
    includeEveryone: false,
    customAmounts: null,
    payments: [],
    participants: people.map(({ minute, status }, index) =>
      person(`p${String(index).padStart(2, '0')}`, minute, status),
    ),
    items: lines.map(({ owner, total, status, weights }, index) => ({
      id: `i${String(index).padStart(2, '0')}`,
      ownerId: `p${String(owner % people.length).padStart(2, '0')}`,
      lineTotalMinor: total,
      status,
      shares: people.flatMap((_person, sharer) => {
        const weight = weights[sharer] ?? 0;
        return weight > 0 ? [{ participantId: `p${String(sharer).padStart(2, '0')}`, weight }] : [];
      }),
    })),
    discounts: discounts.flatMap(({ scope, target, cut }): BillDiscountInput[] => {
      if (scope === 'bill') return [{ scope, targetId: null, ...cut }];
      const count = scope === 'item' ? lines.length : people.length;
      if (count === 0) return [];
      const id = String(target % count).padStart(2, '0');
      return [{ scope, targetId: `${scope === 'item' ? 'i' : 'p'}${id}`, ...cut }];
    }),
  }));

function add(bill: Bill, amount: (entry: Bill['people'][number]) => number): number {
  return bill.people.reduce((total, entry) => total + amount(entry), 0);
}

describe('every table (GO §7.2 invariants)', () => {
  const always = (check: (input: BillInput, bill: Bill) => void) => {
    fc.assert(
      fc.property(anyTable, (input) => {
        check(input, computeBill(input));
      }),
      { numRuns: NUM_RUNS },
    );
  };

  it('adds up exactly: dishes, subtotals, service, tax and totals', () => {
    always((input, bill) => {
      expect(add(bill, (entry) => entry.itemsMinor)).toBe(bill.itemsMinor);
      expect(add(bill, (entry) => entry.discountMinor)).toBe(bill.discountMinor);
      expect(add(bill, (entry) => entry.subtotalMinor)).toBe(bill.subtotalMinor);
      expect(add(bill, (entry) => entry.serviceMinor)).toBe(bill.serviceMinor);
      expect(add(bill, (entry) => entry.taxMinor)).toBe(bill.taxMinor);
      expect(add(bill, (entry) => entry.totalMinor)).toBe(bill.totalMinor);
      expect(bill.lines.reduce((sum, entry) => sum + entry.netMinor, 0)).toBe(bill.itemsMinor);
      expect(bill.totalMinor).toBe(
        bill.itemsMinor -
          bill.discountMinor +
          bill.serviceMinor +
          (input.taxInclusive ? 0 : bill.taxMinor),
      );
    });
  });

  it('splits every line exactly between the people on it', () => {
    always((_input, bill) => {
      const parts = bill.people.flatMap((entry) => entry.items);
      for (const entry of bill.lines) {
        const ofLine = parts.filter((part) => part.itemId === entry.itemId);
        expect(ofLine.reduce((sum, part) => sum + part.amountMinor, 0)).toBe(entry.netMinor);
        expect(ofLine.reduce((sum, part) => sum + part.weight, 0)).toBe(ofLine[0]?.totalWeight);
        expect(entry.netMinor).toBe(entry.grossMinor - entry.discountMinor);
      }
    });
  });

  it('has no negative and no fractional amount', () => {
    always((_input, bill) => {
      const amounts = [bill, ...bill.people].flatMap((entry) => [
        entry.itemsMinor,
        entry.discountMinor,
        entry.subtotalMinor,
        entry.serviceMinor,
        entry.taxMinor,
        entry.totalMinor,
        entry.secondary?.minor ?? 0,
      ]);
      const parts = bill.people.flatMap((entry) => entry.items.map((item) => item.amountMinor));
      const ofLines = bill.lines.flatMap((entry) => [entry.discountMinor, entry.netMinor]);
      for (const amount of [...amounts, ...parts, ...ofLines]) {
        expect(Number.isSafeInteger(amount) && amount >= 0).toBe(true);
      }
    });
  });

  it('is the same bill whatever order everything comes in', () => {
    const shuffled = anyTable.chain((input) => {
      const shuffle = <T>(rows: readonly T[]) =>
        fc.shuffledSubarray([...rows], { minLength: rows.length, maxLength: rows.length });
      return fc.record({
        input: fc.constant(input),
        participants: shuffle(input.participants),
        items: shuffle(input.items),
        discounts: shuffle(input.discounts),
      });
    });
    fc.assert(
      fc.property(shuffled, ({ input, ...order }) => {
        const items = order.items.map((item) => ({
          ...item,
          shares: [...(item.shares ?? [])].reverse(),
        }));
        expect(computeBill({ ...input, ...order, items })).toEqual(computeBill(input));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('gives everyone the same amounts after a dish that costs nothing', () => {
    always((input, bill) => {
      const [first] = input.participants;
      const items = [...input.items, line('free', first?.id ?? '', 0)];
      const after = totals(computeBill({ ...input, items }));
      // Someone who left with nothing gets a card for the free dish, at 0.
      expect(after).toEqual({ ...after, ...totals(bill) });
      expect(Object.values(after).reduce((sum, value) => sum + value, 0)).toBe(bill.totalMinor);
    });
  });

  it('gives everyone else the same amounts without a person who has nothing', () => {
    always((input, bill) => {
      const extra = person('zz', 0);
      const participants = [extra, ...input.participants];
      const people = computeBill({ ...input, participants }).people;
      expect(people.find((entry) => entry.participantId === 'zz')?.totalMinor).toBe(0);
      expect(people.filter((entry) => entry.participantId !== 'zz')).toEqual(bill.people);
    });
  });

  it('shows the other currency for each amount, rounded on its own', () => {
    always((input, bill) => {
      const settings = input.secondary;
      if (!settings) throw new Error('every table here has a rate');
      const other = (minor: number) =>
        input.currency === 'USD'
          ? toSecondary(minor, settings.rate, settings.step, settings.mode)
          : lbpToUsd(minor, settings.rate);
      expect(bill.secondary?.minor).toBe(other(bill.totalMinor));
      for (const entry of bill.people) {
        expect(entry.secondary?.minor).toBe(other(entry.totalMinor));
      }
      expect(bill.secondaryRoundingDifferenceMinor).toBe(
        other(bill.totalMinor) - add(bill, (entry) => entry.secondary?.minor ?? 0),
      );
    });
  });
});

/** Any table, split any way (custom amounts that add up or not), with any payments. */
const anySettledTable: fc.Arbitrary<BillInput> = anyTable.chain((input) => {
  const { totalMinor } = computeBill(input);
  const ids = input.participants.map(({ id }) => id);
  const someone = fc.constantFrom(...ids);
  const paidAmount = fc.oneof(fc.nat({ max: 5_000 }), fc.nat({ max: totalMinor }));
  return fc
    .record({
      splitMode: fc.constantFrom('by_person' as const, 'equal' as const, 'custom' as const),
      includeEveryone: fc.boolean(),
      weights: fc.array(fc.nat({ max: 9 }), { minLength: ids.length, maxLength: ids.length }),
      extra: fc.constantFrom(0, 0, 1, 250),
      payments: fc.array(
        fc.record({
          payerId: fc.oneof(someone, someone, fc.constant(null)),
          allocations: fc.array(fc.record({ participantId: someone, amountMinor: paidAmount }), {
            minLength: 1,
            maxLength: 4,
          }),
          voided: fc.constantFrom(false, false, true),
        }),
        { maxLength: 8 },
      ),
    })
    .map(({ splitMode, includeEveryone, weights, extra, payments }) => {
      const rows = ids.map((id, index) => ({
        id,
        weight: (weights[index] ?? 0) + (index ? 0 : 1),
      }));
      const parts = allocate(totalMinor + extra, rows, ({ weight }) => weight);
      return {
        ...input,
        splitMode,
        includeEveryone,
        customAmounts: Object.fromEntries(parts.map(({ row, part }) => [row.id, part])),
        payments: payments.map((payment, index) => ({ ...payment, id: `pay-${String(index)}` })),
      };
    });
});

describe('every table, however it splits and pays', () => {
  const always = (check: (input: BillInput, bill: Bill) => void) => {
    fc.assert(
      fc.property(anySettledTable, (input) => {
        check(input, computeBill(input));
      }),
      { numRuns: NUM_RUNS },
    );
  };

  it('asks the people for exactly the bill, and changes nothing of what they had', () => {
    always((input, bill) => {
      expect(add(bill, (entry) => entry.totalMinor)).toBe(bill.totalMinor);
      expect(add(bill, (entry) => entry.ownTotalMinor)).toBe(bill.totalMinor);
      const plain = computeBill({ ...input, splitMode: 'by_person' });
      expect(bill.totalMinor).toBe(plain.totalMinor);
      expect(bill.lines).toEqual(plain.lines);
      for (const entry of plain.people) {
        const { items, subtotalMinor, serviceMinor, taxMinor } = entry;
        expect(of(bill, entry.participantId)).toMatchObject({
          items,
          subtotalMinor,
          serviceMinor,
          taxMinor,
          ownTotalMinor: entry.totalMinor,
        });
      }
    });
  });

  it('splits equally to the cent, the first to join paying the cents left over', () => {
    always((input, bill) => {
      if (input.splitMode !== 'equal') return;
      const inIt = bill.people.map((entry) => entry.totalMinor).filter((amount) => amount > 0);
      expect(inIt).toEqual([...inIt].sort((a, b) => b - a));
      expect((inIt[0] ?? 0) - (inIt.at(-1) ?? 0)).toBeLessThanOrEqual(1);
    });
  });

  it('puts custom amounts in force only when they add up to the bill', () => {
    always((input, bill) => {
      if (input.splitMode !== 'custom') {
        expect(bill).toMatchObject({ splitMode: input.splitMode, customLeftMinor: null });
        return;
      }
      const amounts = input.customAmounts ?? {};
      const set = Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
      expect(bill.customLeftMinor).toBe(bill.totalMinor - set);
      expect(bill.splitMode).toBe(bill.customLeftMinor === 0 ? 'custom' : 'by_person');
      for (const entry of bill.people) {
        expect(entry.totalMinor).toBe(
          bill.splitMode === 'custom' ? amounts[entry.participantId] : entry.ownTotalMinor,
        );
      }
    });
  });

  it('accounts for every cent paid: part = paid + due − overpaid, for each and for all', () => {
    always((input, bill) => {
      for (const entry of [bill, ...bill.people]) {
        const { totalMinor, paidMinor, dueMinor, overpaidMinor } = entry;
        expect(totalMinor).toBe(paidMinor + dueMinor - overpaidMinor);
        for (const amount of [totalMinor, paidMinor, dueMinor, overpaidMinor]) {
          expect(Number.isSafeInteger(amount) && amount >= 0).toBe(true);
        }
      }
      const counted = input.payments.filter(({ voided }) => !voided);
      const paid = counted.flatMap(({ allocations }) => allocations);
      expect(bill.paidMinor).toBe(paid.reduce((sum, part) => sum + part.amountMinor, 0));
    });
  });

  it('gives each person the status their payments say', () => {
    always((input, bill) => {
      const counted = input.payments.filter(({ voided }) => !voided);
      for (const { participantId, dueMinor, paidMinor, ...entry } of bill.people) {
        expect(dueMinor === 0 || entry.overpaidMinor === 0).toBe(true);
        expect(['paid', 'covered_by'].includes(entry.status)).toBe(dueMinor === 0);
        if (dueMinor > 0) expect(entry.status).toBe(paidMinor > 0 ? 'partial' : 'unpaid');
        expect(entry.coveredByIds.length > 0).toBe(entry.status === 'covered_by');
        expect(entry.coveredByIds).not.toContain(participantId);
        for (const payer of entry.coveredByIds) {
          const theirs = counted.filter(({ payerId }) => payerId === payer);
          const forThem = theirs.flatMap(({ allocations }) => allocations);
          expect(forThem.some((part) => part.participantId === participantId)).toBe(true);
        }
      }
    });
  });

  it('is the bill as it was once every payment is voided', () => {
    always((input) => {
      const voided = input.payments.map((payment) => ({ ...payment, voided: true }));
      expect(computeBill({ ...input, payments: voided })).toEqual(
        computeBill({ ...input, payments: [] }),
      );
    });
  });

  it('is the same bill whatever order people, lines and payments come in', () => {
    always((input, bill) => {
      const reversed = {
        ...input,
        participants: [...input.participants].reverse(),
        items: [...input.items].reverse(),
        payments: [...input.payments].reverse().map((payment) => ({
          ...payment,
          allocations: [...payment.allocations].reverse(),
        })),
        customAmounts: Object.fromEntries(Object.entries(input.customAmounts ?? {}).reverse()),
      };
      expect(computeBill(reversed)).toEqual(bill);
    });
  });
});
