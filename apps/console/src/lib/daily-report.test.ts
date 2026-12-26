import { describe, expect, it } from 'vitest';

import {
  type DailyReport,
  formatDay,
  isQuietDay,
  neighbourDays,
  paymentCount,
  reportCsvUrl,
  reportDay,
  reportHref,
  type ReportMoney,
  salesRows,
  usedDrawers,
  voidedRows,
} from './daily-report';

const RID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
const LATEST = '2026-12-24';

function money(changes: Partial<ReportMoney> = {}): ReportMoney {
  return {
    currency: 'USD',
    itemsMinor: 0,
    discountMinor: 0,
    subtotalMinor: 0,
    serviceMinor: 0,
    addedTaxMinor: 0,
    totalMinor: 0,
    paidMinor: 0,
    returnedMinor: 0,
    unsettledMinor: 0,
    unsettledTables: 0,
    tipMinor: 0,
    methods: [],
    voidedDishesMinor: 0,
    voidedPaymentsMinor: 0,
    ...changes,
  };
}

function report(changes: Partial<DailyReport> = {}): DailyReport {
  return {
    date: LATEST,
    timezone: 'Asia/Beirut',
    from: '2026-12-24T03:00:00.000Z',
    to: '2026-12-25T03:00:00.000Z',
    tables: 0,
    covers: 0,
    averagePeople: 0,
    dishesSold: 0,
    voidedDishes: 0,
    voidedPayments: 0,
    money: [money()],
    cash: [
      { currency: 'USD', receivedMinor: 0, changeMinor: 0, keptMinor: 0 },
      { currency: 'LBP', receivedMinor: 0, changeMinor: 0, keptMinor: 0 },
    ],
    lbpRates: [],
    ...changes,
  };
}

describe('the day the report shows', () => {
  it('is the one in the address, up to the day it is now', () => {
    expect(reportDay('2026-12-01', LATEST)).toBe('2026-12-01');
    expect(reportDay(LATEST, LATEST)).toBe(LATEST);
    expect(reportDay('2000-01-01', LATEST)).toBe('2000-01-01');
  });

  it('is the latest one for anything else, never an error', () => {
    for (const asked of [
      undefined,
      '',
      'yesterday',
      '2026-12-25',
      '1999-12-31',
      '2026-02-30',
      '2026-13-01',
      '24/12/2026',
      '2026-12-24T00:00',
      ' 2026-12-01',
    ]) {
      expect(reportDay(asked, LATEST), String(asked)).toBe(LATEST);
    }
  });

  it('has a day before and after it, across months and years, but none that has not begun', () => {
    expect(neighbourDays('2026-12-01', LATEST)).toEqual({
      before: '2026-11-30',
      after: '2026-12-02',
    });
    expect(neighbourDays('2024-02-29', LATEST)).toEqual({
      before: '2024-02-28',
      after: '2024-03-01',
    });
    expect(neighbourDays('2025-12-31', LATEST).after).toBe('2026-01-01');
    expect(neighbourDays(LATEST, LATEST)).toEqual({ before: '2026-12-23', after: null });
    expect(neighbourDays('2000-01-01', LATEST).before).toBeNull();
  });

  it('is in the address, except for the latest one', () => {
    const path = `/r/${RID}/reports`;
    expect(reportHref(path, '2026-12-01', LATEST)).toBe(`${path}?date=2026-12-01`);
    expect(reportHref(path, LATEST, LATEST)).toBe(path);
  });

  it('is written out in the reader’s language, with the digits every screen uses', () => {
    expect(formatDay(LATEST, 'en')).toBe('Thursday, December 24, 2026');
    const arabic = formatDay(LATEST, 'ar');
    expect(arabic).toContain('الخميس');
    expect(arabic).toContain('24');
    expect(arabic).toContain('2026');
  });

  it('has its file at the API', () => {
    expect(
      reportCsvUrl({ apiUrl: 'https://api.radd.test', restaurantId: RID, day: '2026-12-01' }),
    ).toBe(`https://api.radd.test/v1/restaurants/${RID}/reports/daily.csv?date=2026-12-01`);
  });
});

describe('the figures', () => {
  it('says that nothing happened only when nothing did', () => {
    expect(isQuietDay(report())).toBe(true);
    expect(isQuietDay(report({ tables: 1 }))).toBe(false);
    // A table whose only dish was voided closes with nothing on its bill, and still counts here.
    expect(isQuietDay(report({ voidedDishes: 1 }))).toBe(false);
    expect(isQuietDay(report({ voidedPayments: 1 }))).toBe(false);
    expect(isQuietDay(report({ money: [money({ tipMinor: 200 })] }))).toBe(false);
    expect(isQuietDay(report({ money: [money({ paidMinor: 200 })] }))).toBe(false);
  });

  it('lists what the bills are made of, which adds up to their total', () => {
    const plain = money({
      itemsMinor: 5_000,
      discountMinor: 500,
      subtotalMinor: 4_500,
      serviceMinor: 450,
      totalMinor: 4_950,
    });
    expect(salesRows(plain)).toEqual([
      { key: 'items', minor: 5_000 },
      { key: 'discount', minor: -500 },
      { key: 'service', minor: 450 },
    ]);
    const taxed = money({ ...plain, addedTaxMinor: 545, totalMinor: 5_495 });
    expect(salesRows(taxed).at(-1)).toEqual({ key: 'addedTax', minor: 545 });
    for (const day of [plain, taxed]) {
      expect(salesRows(day).reduce((sum, { minor }) => sum + minor, 0)).toBe(day.totalMinor);
    }
    // No discount is a plain zero, never minus nothing.
    expect(Object.is(salesRows(money())[1]?.minor, 0)).toBe(true);
  });

  it('counts the payments of every way to pay', () => {
    expect(paymentCount(money())).toBe(0);
    expect(
      paymentCount(
        money({
          methods: [
            { method: 'cash', payments: 3, amountMinor: 1, tipMinor: 0 },
            { method: 'card', payments: 2, amountMinor: 1, tipMinor: 0 },
          ],
        }),
      ),
    ).toBe(5);
  });

  it('shows a drawer that only gave change, and none that stayed shut', () => {
    const pounds = {
      currency: 'LBP',
      receivedMinor: 0,
      changeMinor: 80_000,
      keptMinor: -80_000,
    } as const;
    const day = report();
    expect(usedDrawers(day)).toEqual([]);
    expect(usedDrawers({ ...day, cash: [...day.cash.slice(0, 1), pounds] })).toEqual([pounds]);
  });

  it('lists what was voided, in the currencies it was in', () => {
    expect(voidedRows(report())).toEqual([]);
    expect(
      voidedRows(
        report({
          voidedDishes: 2,
          voidedPayments: 1,
          money: [
            money({ voidedDishesMinor: 900 }),
            money({ currency: 'LBP', voidedDishesMinor: 100_000, voidedPaymentsMinor: 50_000 }),
          ],
        }),
      ),
    ).toEqual([
      {
        key: 'dishes',
        count: 2,
        amounts: [
          { currency: 'USD', minor: 900 },
          { currency: 'LBP', minor: 100_000 },
        ],
      },
      { key: 'payments', count: 1, amounts: [{ currency: 'LBP', minor: 50_000 }] },
    ]);
    // A free dish voided is still one dish, at nothing.
    expect(voidedRows(report({ voidedDishes: 1 }))).toEqual([
      { key: 'dishes', count: 1, amounts: [{ currency: 'USD', minor: 0 }] },
    ]);
  });
});
