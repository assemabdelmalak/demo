import { type components } from '@radd/api-client';

import { latinDigitsLocale } from './numbers';

/**
 * **Reports → Daily** (P5-T05.b, ADR-074): which day the page shows, and what it shows of the API's
 * answer. Pure. Every amount is the API's; nothing is worked out here but signs, the sum of a
 * column, and which lines are worth showing.
 */
export type DailyReport = components['schemas']['DailyReportDto'];
export type ReportMoney = DailyReport['money'][number];
type Currency = ReportMoney['currency'];

// ── The day ───────────────────────────────────────────────────────────────────────────────────

/** The first day the API answers for. */
export const FIRST_REPORT_DAY = '2000-01-01';

const DAY_MS = 24 * 60 * 60 * 1000;

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00.000Z`);
  // "2026-02-30" is a day of March to some browsers' and Node's clocks: it has to come back as it was.
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/**
 * The day to show: the one in the address when it is a day that has begun, else `latest`, the
 * business day it is now. A mistyped or a coming day is no error page.
 */
export function reportDay(asked: string | undefined, latest: string): string {
  if (asked === undefined || !isDay(asked)) return latest;
  return asked >= FIRST_REPORT_DAY && asked <= latest ? asked : latest;
}

/** `days` after `day`, or before it. */
function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The days on both sides of `day`; null where there is none to show. */
export function neighbourDays(
  day: string,
  latest: string,
): { before: string | null; after: string | null } {
  return {
    before: day > FIRST_REPORT_DAY ? shiftDay(day, -1) : null,
    after: day < latest ? shiftDay(day, 1) : null,
  };
}

/** The page's address for `day`. The latest day has none of its own, so a bookmark stays today's. */
export function reportHref(path: string, day: string, latest: string): string {
  return day === latest ? path : `${path}?date=${day}`;
}

/** "Thursday, 24 December 2026" in the reader's language. */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(latinDigitsLocale(locale), {
    dateStyle: 'full',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00.000Z`));
}

/** Where the day's file is: the API itself, which saves it under a name of its own. */
export function reportCsvUrl({
  apiUrl,
  restaurantId,
  day,
}: {
  apiUrl: string;
  restaurantId: string;
  day: string;
}): string {
  return new URL(`/v1/restaurants/${restaurantId}/reports/daily.csv?date=${day}`, apiUrl).href;
}

// ── The figures ───────────────────────────────────────────────────────────────────────────────

/** Whether nothing happened that day: one sentence then says so, instead of a page of zeros. */
export function isQuietDay(report: DailyReport): boolean {
  return (
    report.tables === 0 &&
    report.voidedDishes === 0 &&
    report.voidedPayments === 0 &&
    report.money.every(({ paidMinor, tipMinor }) => paidMinor === 0 && tipMinor === 0)
  );
}

export type SalesKey = 'items' | 'discount' | 'service' | 'addedTax';

/** What the bills are made of, down to their total; the discount is taken off. */
export function salesRows(money: ReportMoney): { key: SalesKey; minor: number }[] {
  return [
    { key: 'items' as const, minor: money.itemsMinor },
    { key: 'discount' as const, minor: 0 - money.discountMinor },
    { key: 'service' as const, minor: money.serviceMinor },
    // Only where the restaurant adds tax on top of its prices.
    ...(money.addedTaxMinor === 0
      ? []
      : [{ key: 'addedTax' as const, minor: money.addedTaxMinor }]),
  ];
}

/** How many payments there were, whatever they were paid with. */
export function paymentCount(money: ReportMoney): number {
  return money.methods.reduce((sum, { payments }) => sum + payments, 0);
}

/** The drawers that cash went into or came out of. */
export function usedDrawers(report: DailyReport): DailyReport['cash'] {
  return report.cash.filter(
    ({ receivedMinor, changeMinor }) => receivedMinor !== 0 || changeMinor !== 0,
  );
}

export interface VoidedRow {
  key: 'dishes' | 'payments';
  count: number;
  /** What they came to, in each currency the day's bills were in. */
  amounts: { currency: Currency; minor: number }[];
}

/** What was voided: in none of the day's totals, so shown on its own, and only when there is any. */
export function voidedRows(report: DailyReport): VoidedRow[] {
  const amounts = (minorOf: (money: ReportMoney) => number) => {
    const all = report.money.map((money) => ({
      currency: money.currency,
      minor: minorOf(money),
    }));
    const some = all.filter(({ minor }) => minor !== 0);
    return some.length > 0 ? some : all.slice(0, 1);
  };
  return [
    {
      key: 'dishes' as const,
      count: report.voidedDishes,
      amounts: amounts((money) => money.voidedDishesMinor),
    },
    {
      key: 'payments' as const,
      count: report.voidedPayments,
      amounts: amounts((money) => money.voidedPaymentsMinor),
    },
  ].filter(({ count }) => count > 0);
}
