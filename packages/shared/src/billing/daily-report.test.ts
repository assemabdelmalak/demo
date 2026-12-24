import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type Currency } from '../enums.js';
import { type BillDocument } from '../ordering/receipt.js';
import { dailyReportSchema } from '../ordering/report.js';
import { type BillInput, computeBill } from './compute-bill.js';
import {
  cashKept,
  dailyReport,
  type DailyReportInput,
  paymentChoiceOf,
  type ReportPayment,
} from './daily-report.js';

const uuid = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const usd = (amount: number) => ({ currency: 'USD' as const, amount });
const lbp = (amount: number) => ({ currency: 'LBP' as const, amount });

/** One table: people 1, 2, … with a dish each at these prices. */
interface TableInput {
  table: number;
  prices: number[];
  /** Paid by card for the person at this place in `prices`; more or less than their part. */
  paid?: number[];
  discounts?: BillInput['discounts'];
  currency?: Currency;
  serviceBps?: number;
  taxInclusive?: boolean;
  quantity?: number;
  lbpRate?: number;
}

function closedTable(input: TableInput): BillDocument {
  const { table, prices, paid = [], quantity = 1, lbpRate = 89_500 } = input;
  const person = (index: number) => uuid(table * 100 + index + 1);
  const dish = (index: number) => uuid(table * 100 + index + 50);
  const people = prices.length > 0 ? prices.map((_, index) => person(index)) : [person(0)];
  const bill = computeBill({
    currency: input.currency ?? 'USD',
    participants: people.map((id) => ({
      id,
      joinedAt: '2026-12-24T18:00:00.000Z',
      status: 'active',
    })),
    items: prices.map((lineTotalMinor, index) => ({
      id: dish(index),
      ownerId: person(index),
      lineTotalMinor,
      status: 'served',
    })),
    discounts: input.discounts ?? [],
    serviceBps: input.serviceBps ?? 0,
    taxBps: 1_100,
    taxInclusive: input.taxInclusive ?? true,
    taxAppliesToService: true,
    secondary: null,
    splitMode: 'by_person',
    includeEveryone: false,
    customAmounts: null,
    payments: paid.map((amountMinor, index) => ({
      id: uuid(table * 100 + index + 80),
      payerId: null,
      allocations: [{ participantId: person(index), amountMinor }],
      voided: false,
    })),
  });
  return {
    v: 1,
    sessionId: uuid(table),
    restaurant: { name: { en: 'Beit Tayta' }, timezone: 'Asia/Beirut' },
    table: { label: String(table) },
    groupOrdering: true,
    openedAt: '2026-12-24T18:00:00.000Z',
    closedAt: '2026-12-24T20:00:00.000Z',
    lbpRate,
    serviceBps: input.serviceBps ?? 0,
    people: people.map((id) => ({ id, displayName: 'Rami' })),
    dishes: prices.map((_, index) => ({
      itemId: dish(index),
      quantity,
      name: { en: 'Hummus' },
      variantName: null,
      options: [],
    })),
    payments: [],
    bill,
  };
}

function payment(table: number, input: Partial<ReportPayment> = {}): ReportPayment {
  return {
    sessionId: uuid(table),
    method: 'card',
    amountMinor: 100,
    tipMinor: 0,
    tendered: null,
    changeGiven: null,
    lbpRateUsed: 89_500,
    recordedAt: new Date('2026-12-24T19:30:00.000Z'),
    voidedAt: null,
    ...input,
  };
}

function report(input: Partial<DailyReportInput>) {
  const answer = dailyReport({
    date: '2026-12-24',
    timezone: 'Asia/Beirut',
    currency: 'USD',
    bills: [],
    payments: [],
    voidedLines: [],
    ...input,
  });
  // It is exactly what the API's schema says, with nothing more.
  expect(dailyReportSchema.parse(answer)).toEqual(answer);
  return answer;
}

describe('dailyReport (P5-T05.a, ADR-074)', () => {
  it('adds up the day’s tables, what was paid and how', () => {
    const answer = report({
      bills: [
        // $30, a $5 discount on the bill, 10 % service.
        closedTable({
          table: 1,
          prices: [1_000, 2_000],
          discounts: [{ scope: 'bill', targetId: null, type: 'amount', value: 500 }],
          serviceBps: 1_000,
          quantity: 2,
          paid: [916, 1_834],
        }),
        closedTable({ table: 2, prices: [400], paid: [400], lbpRate: 90_000 }),
      ],
      payments: [
        payment(1, { method: 'whish', amountMinor: 916, tipMinor: 100 }),
        payment(1, { method: 'card', amountMinor: 1_834 }),
        payment(2, { method: 'card', amountMinor: 400, tipMinor: 50, lbpRateUsed: 90_000 }),
      ],
    });
    expect(answer).toMatchObject({
      date: '2026-12-24',
      from: '2026-12-24T03:00:00.000Z',
      to: '2026-12-25T03:00:00.000Z',
      tables: 2,
      covers: 3,
      averagePeople: 1.5,
      dishesSold: 5,
      voidedDishes: 0,
      voidedPayments: 0,
      lbpRates: [89_500, 90_000],
    });
    expect(answer.money).toEqual([
      {
        currency: 'USD',
        itemsMinor: 3_400,
        discountMinor: 500,
        subtotalMinor: 2_900,
        serviceMinor: 250,
        addedTaxMinor: 0,
        totalMinor: 3_150,
        paidMinor: 3_150,
        returnedMinor: 0,
        unsettledMinor: 0,
        unsettledTables: 0,
        tipMinor: 150,
        methods: [
          { method: 'card', payments: 2, amountMinor: 2_234, tipMinor: 50 },
          { method: 'whish', payments: 1, amountMinor: 916, tipMinor: 100 },
        ],
        voidedDishesMinor: 0,
        voidedPaymentsMinor: 0,
      },
    ]);
  });

  it('counts mixed cash in the drawer it went to or came from', () => {
    const answer = report({
      bills: [closedTable({ table: 1, prices: [1_283], paid: [1_283] })],
      payments: [
        payment(1, {
          method: 'cash_usd',
          amountMinor: 1_283,
          tendered: [usd(2_000)],
          changeGiven: [usd(700), lbp(15_000)],
        }),
      ],
    });
    // Stored as dollars, and the pounds of its change came out of the other drawer.
    expect(answer.money[0]?.methods).toEqual([
      { method: 'cash', payments: 1, amountMinor: 1_283, tipMinor: 0 },
    ]);
    expect(answer.cash).toEqual([
      { currency: 'USD', receivedMinor: 2_000, changeMinor: 700, keptMinor: 1_300 },
      { currency: 'LBP', receivedMinor: 0, changeMinor: 15_000, keptMinor: -15_000 },
    ]);
  });

  it('adds cash in both currencies together as one way to pay', () => {
    const answer = report({
      bills: [closedTable({ table: 1, prices: [1_000, 500], paid: [1_000, 500] })],
      payments: [
        payment(1, { method: 'cash_usd', amountMinor: 1_000, tendered: [usd(1_000)] }),
        payment(1, {
          method: 'cash_lbp',
          amountMinor: 500,
          tendered: [lbp(500_000)],
          changeGiven: [lbp(50_000)],
        }),
      ],
    });
    expect(answer.money[0]?.methods).toEqual([
      { method: 'cash', payments: 2, amountMinor: 1_500, tipMinor: 0 },
    ]);
    expect(answer.cash.map(({ keptMinor }) => keptMinor)).toEqual([1_000, 450_000]);
  });

  it('shows what stayed unpaid, what was given back, and never lets one hide the other', () => {
    const answer = report({
      bills: [
        closedTable({ table: 1, prices: [800, 400], paid: [500] }),
        closedTable({ table: 2, prices: [400], paid: [700] }),
      ],
      payments: [payment(1, { amountMinor: 500 }), payment(2, { amountMinor: 700 })],
    });
    expect(answer.money[0]).toMatchObject({
      totalMinor: 1_600,
      paidMinor: 1_200,
      returnedMinor: 300,
      unsettledMinor: 700,
      unsettledTables: 1,
    });
  });

  it('keeps voided payments and dishes out of the totals and says how much they were', () => {
    const answer = report({
      bills: [closedTable({ table: 1, prices: [400], paid: [400] })],
      payments: [
        payment(1, { amountMinor: 400 }),
        payment(1, {
          method: 'cash_usd',
          amountMinor: 900,
          tipMinor: 100,
          tendered: [usd(1_000)],
          lbpRateUsed: 1,
          voidedAt: new Date('2026-12-24T19:40:00.000Z'),
        }),
      ],
      voidedLines: [{ sessionId: uuid(1), quantity: 2, lineTotalMinor: 1_200 }],
    });
    expect(answer).toMatchObject({ dishesSold: 1, voidedDishes: 2, voidedPayments: 1 });
    expect(answer.money[0]).toMatchObject({
      paidMinor: 400,
      tipMinor: 0,
      methods: [{ method: 'card', payments: 1 }],
      voidedDishesMinor: 1_200,
      voidedPaymentsMinor: 900,
    });
    expect(answer.cash.every(({ receivedMinor }) => receivedMinor === 0)).toBe(true);
    expect(answer.lbpRates).toEqual([89_500]);
  });

  it('names tax only where it was added on top of the prices', () => {
    const answer = report({
      bills: [
        closedTable({ table: 1, prices: [1_000], taxInclusive: false }),
        closedTable({ table: 2, prices: [1_000] }),
      ],
    });
    expect(answer.money[0]).toMatchObject({ addedTaxMinor: 110, totalMinor: 2_110 });
  });

  it('does not count a table that closed with nothing on it', () => {
    const answer = report({
      bills: [closedTable({ table: 1, prices: [] }), closedTable({ table: 2, prices: [400, 400] })],
    });
    expect(answer).toMatchObject({ tables: 1, covers: 2, averagePeople: 2 });
  });

  it('is all zeros in the restaurant’s currency for a day without tables', () => {
    const answer = report({ currency: 'LBP' });
    expect(answer).toMatchObject({ tables: 0, covers: 0, averagePeople: 0, lbpRates: [] });
    expect(answer.money).toHaveLength(1);
    expect(answer.money[0]).toMatchObject({ currency: 'LBP', totalMinor: 0, methods: [] });
  });

  it('never adds dollars to pounds when the owner changed currency during the day', () => {
    const answer = report({
      bills: [
        closedTable({ table: 1, prices: [90_000], currency: 'LBP', paid: [90_000] }),
        closedTable({ table: 2, prices: [400], paid: [400] }),
      ],
      payments: [payment(1, { amountMinor: 90_000 }), payment(2, { amountMinor: 400 })],
      voidedLines: [{ sessionId: uuid(1), quantity: 1, lineTotalMinor: 5_000 }],
    });
    expect(
      answer.money.map(({ currency, totalMinor, paidMinor, voidedDishesMinor }) => [
        currency,
        totalMinor,
        paidMinor,
        voidedDishesMinor,
      ]),
    ).toEqual([
      ['USD', 400, 400, 0],
      ['LBP', 90_000, 90_000, 5_000],
    ]);
  });

  it('refuses a payment of a table that is not among the day’s', () => {
    expect(() => report({ payments: [payment(7)] })).toThrow(RangeError);
  });

  it('always adds up: total is paid less returned plus unsettled, and the ways to pay are what was paid', () => {
    const table = fc.record({
      prices: fc.array(fc.integer({ min: 0, max: 5_000_000 }), { maxLength: 5 }),
      paid: fc.array(fc.integer({ min: 0, max: 5_000_000 }), { maxLength: 5 }),
      discountBps: fc.integer({ min: 0, max: 10_000 }),
      serviceBps: fc.integer({ min: 0, max: 2_000 }),
      taxInclusive: fc.boolean(),
      tip: fc.integer({ min: 0, max: 10_000 }),
      method: fc.constantFrom('card', 'cash_usd', 'cash_lbp', 'whish', 'omt'),
    });
    fc.assert(
      fc.property(fc.array(table, { maxLength: 8 }), (tables) => {
        const bills = tables.map(({ prices, paid, discountBps, ...rest }, index) =>
          closedTable({
            ...rest,
            table: index + 1,
            prices,
            paid: paid.slice(0, prices.length),
            discounts: [{ scope: 'bill', targetId: null, type: 'percent', value: discountBps }],
          }),
        );
        const payments = tables.flatMap(({ prices, paid, method, tip }, index) =>
          paid
            .slice(0, prices.length)
            .map((amountMinor) => payment(index + 1, { method, amountMinor, tipMinor: tip })),
        );
        const [money] = report({ bills, payments }).money;
        if (!money) throw new Error('no money');
        expect(money.subtotalMinor).toBe(money.itemsMinor - money.discountMinor);
        expect(money.totalMinor).toBe(
          money.subtotalMinor + money.serviceMinor + money.addedTaxMinor,
        );
        expect(money.totalMinor).toBe(money.paidMinor - money.returnedMinor + money.unsettledMinor);
        expect(money.paidMinor).toBe(bills.reduce((sum, { bill }) => sum + bill.paidMinor, 0));
        for (const key of ['amountMinor', 'tipMinor'] as const) {
          expect(money.methods.reduce((sum, entry) => sum + entry[key], 0)).toBe(
            key === 'amountMinor' ? money.paidMinor : money.tipMinor,
          );
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('a payment in the report', () => {
  it('calls cash one way to pay, and leaves the others as they are', () => {
    expect(paymentChoiceOf('cash_usd')).toBe('cash');
    expect(paymentChoiceOf('cash_lbp')).toBe('cash');
    expect(paymentChoiceOf('bank_transfer')).toBe('bank_transfer');
  });

  it('leaves nothing in a drawer it never touched', () => {
    const cash = { tendered: [usd(500)], changeGiven: null };
    expect(cashKept(cash, 'USD')).toBe(500);
    expect(cashKept(cash, 'LBP')).toBe(0);
  });
});
