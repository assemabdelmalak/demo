import { z } from 'zod';

import { CURRENCIES } from '../enums.js';
import { PAYMENT_CHOICES } from './bill.js';

/**
 * The daily report (P5-T05.a, ADR-074): which day a table counts in, and the report's answer.
 * What it adds up is `dailyReport()` in `billing/daily-report.ts`.
 */

// ── The business day ─────────────────────────────────────────────────────────────────────────

/** A restaurant's day starts at 05:00 on its own clock, so a late night counts with its evening. */
export const BUSINESS_DAY_START_HOUR = 5;

interface LocalTime {
  /** `YYYY-MM-DD`. */
  date: string;
  hour: number;
  minute: number;
  second: number;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/** The date and time at `at` on `timeZone`'s clock. */
function localTime(at: Date, timeZone: string): LocalTime {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    clocks.set(timeZone, clock);
  }
  const parts = Object.fromEntries(clock.formatToParts(at).map((part) => [part.type, part.value]));
  return {
    date: [parts.year, parts.month, parts.day].join('-'),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM-DD HH:MM` on `timeZone`'s clock, for a file people open in a spreadsheet. */
export function localDateTime(at: Date, timeZone: string): string {
  const { date, hour, minute } = localTime(at, timeZone);
  return `${date} ${pad(hour)}:${pad(minute)}`;
}

function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** The moment `timeZone`'s clock shows 05:00 on `date`. */
function startOfDay(date: string, timeZone: string): Date {
  const wanted = Date.parse(`${date}T${pad(BUSINESS_DAY_START_HOUR)}:00:00.000Z`);
  // How far the zone's clock is ahead changes with summer time, so it is read again at the moment
  // the first reading gives.
  const ahead = (at: number): number => {
    const { date: day, hour, minute, second } = localTime(new Date(at), timeZone);
    return Date.parse(`${day}T${pad(hour)}:${pad(minute)}:${pad(second)}.000Z`) - at;
  };
  return new Date(wanted - ahead(wanted - ahead(wanted)));
}

/** The business day (`YYYY-MM-DD`) a moment counts in: before 05:00 it is still the day before. */
export function businessDayOf(at: Date, timeZone: string): string {
  const { date, hour } = localTime(at, timeZone);
  return hour < BUSINESS_DAY_START_HOUR ? addDays(date, -1) : date;
}

/** From 05:00 on `date` to 05:00 the next day, that one not included. */
export function businessDayRange(date: string, timeZone: string): { from: Date; to: Date } {
  return { from: startOfDay(date, timeZone), to: startOfDay(addDays(date, 1), timeZone) };
}

// ── The request and the answer ───────────────────────────────────────────────────────────────

/** `GET /v1/restaurants/{rid}/reports/daily` and `daily.csv`; the day it is now without `date`. */
export const dailyReportQuerySchema = z.strictObject({
  date: z.iso
    .date()
    .refine((date) => date >= '2000-01-01' && date < '2100-01-01', { error: 'Not a day we know' })
    .optional(),
});
export type DailyReportQuery = z.infer<typeof dailyReportQuerySchema>;

const minor = z.int();
const count = z.int();

/** The day's bills in one base currency, and what was paid of them. */
export const reportMoneySchema = z.object({
  currency: z.enum(CURRENCIES),
  /** The dishes at the prices they were ordered at, before any discount. */
  itemsMinor: minor,
  /** Every discount: on dishes, people and whole bills. */
  discountMinor: minor,
  /** `itemsMinor` less `discountMinor`. */
  subtotalMinor: minor,
  serviceMinor: minor,
  /** Tax added on top of the prices; 0 where prices already hold it. */
  addedTaxMinor: minor,
  /** What the bills came to: subtotal, service and added tax. */
  totalMinor: minor,
  /** What was paid of the bills, without tips. */
  paidMinor: minor,
  /** Paid above a bill that then went down; staff gave it back when the table closed. */
  returnedMinor: minor,
  /** Still owed when a manager closed the table anyway: total less paid, plus returned. */
  unsettledMinor: minor,
  unsettledTables: count,
  tipMinor: minor,
  /** The ways to pay that were used, always in the same order. Cash is one, whatever its currency. */
  methods: z.array(
    z.object({
      method: z.enum(PAYMENT_CHOICES),
      payments: count,
      /** Without the tip. */
      amountMinor: minor,
      tipMinor: minor,
    }),
  ),
  /** Dishes the restaurant had taken on and staff voided, at their price; in none of the above. */
  voidedDishesMinor: minor,
  /** Payments a manager took back; in none of the above. */
  voidedPaymentsMinor: minor,
});
export type ReportMoney = z.infer<typeof reportMoneySchema>;

/**
 * One business day of a restaurant. A table counts on the day it closed, with all its payments, so
 * the money always adds up: total = paid − returned + unsettled.
 */
export const dailyReportSchema = z.object({
  date: z.iso.date(),
  timezone: z.string(),
  /** 05:00 on `date`, and 05:00 the day after, which is not in it. */
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  /** Tables that closed with something on their bill. */
  tables: count,
  /** Everyone with a card on those bills, also people who had nothing. */
  covers: count,
  /** Covers per table to one decimal; 0 without tables. */
  averagePeople: z.number(),
  dishesSold: count,
  voidedDishes: count,
  voidedPayments: count,
  /** One entry for each currency the day's bills were in: one, unless the owner changed it. */
  money: z.array(reportMoneySchema),
  /**
   * The cash that changed hands, dollars and pounds, tips in it. `keptMinor` is what the drawer
   * gained: below 0 when change was given in a currency nobody paid in. Money given back when a
   * table closed (`returnedMinor`) is not taken off, since nobody records what it was given in.
   */
  cash: z.array(
    z.object({
      currency: z.enum(CURRENCIES),
      receivedMinor: minor,
      changeMinor: minor,
      keptMinor: minor,
    }),
  ),
  /** The LBP per USD rates the bills and payments used, lowest first. */
  lbpRates: z.array(z.int().positive()),
});
export type DailyReport = z.infer<typeof dailyReportSchema>;
