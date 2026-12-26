import { CURRENCIES, type Currency, type PaymentMethod } from '../enums.js';
import { PAYMENT_CHOICES, type PaymentChoice } from '../ordering/bill.js';
import { type BillDocument } from '../ordering/receipt.js';
import { businessDayRange, type DailyReport, type ReportMoney } from '../ordering/report.js';
import { assertAmount } from './allocate.js';

/**
 * What a restaurant took in one business day (P5-T05.a, ADR-074): one pure function over the bills
 * kept when the day's tables closed and those tables' payments. It works out no bill again: every
 * amount is the kept one's or a payment's, added up.
 */

/** A payment of one of the day's tables, voided ones too. */
export interface ReportPayment {
  sessionId: string;
  method: PaymentMethod;
  /** In the base currency of its table's bill, like the tip. */
  amountMinor: number;
  tipMinor: number;
  /** The cash handed over and handed back; null for any other way to pay. */
  tendered: readonly { currency: Currency; amount: number }[] | null;
  changeGiven: readonly { currency: Currency; amount: number }[] | null;
  lbpRateUsed: number | null;
  recordedAt: Date;
  voidedAt: Date | null;
}

/** A line of one of the day's tables that staff voided. */
export interface ReportVoidedLine {
  sessionId: string;
  quantity: number;
  lineTotalMinor: number;
}

export interface DailyReportInput {
  date: string;
  timezone: string;
  /** The restaurant's base currency now, for a day without bills. */
  currency: Currency;
  /** The bills of the tables that closed in the day. */
  bills: readonly BillDocument[];
  payments: readonly ReportPayment[];
  voidedLines: readonly ReportVoidedLine[];
}

/** How the report names a way to pay: cash is one, whatever it was paid in (ADR-072). */
export function paymentChoiceOf(method: PaymentMethod): PaymentChoice {
  return method === 'cash_usd' || method === 'cash_lbp' ? 'cash' : method;
}

/** What a payment left in the drawer of `currency`: below 0 when it only took change from it. */
export function cashKept(
  payment: Pick<ReportPayment, 'tendered' | 'changeGiven'>,
  currency: Currency,
): number {
  return cashIn(payment.tendered, currency) - cashIn(payment.changeGiven, currency);
}

function cashIn(cash: ReportPayment['tendered'], currency: Currency): number {
  return total((cash ?? []).filter((entry) => entry.currency === currency).map((c) => c.amount));
}

function total(amounts: readonly number[]): number {
  const sum = amounts.reduce((acc, amount) => acc + amount, 0);
  assertAmount(sum, 'a total');
  return sum;
}

function moneyIn(
  currency: Currency,
  { bills, payments, voidedLines }: DailyReportInput,
  currencyOf: (sessionId: string) => Currency,
): ReportMoney {
  const inCurrency = bills.filter(({ bill }) => bill.currency === currency).map(({ bill }) => bill);
  const theirs = payments.filter(({ sessionId }) => currencyOf(sessionId) === currency);
  const counted = theirs.filter(({ voidedAt }) => voidedAt === null);
  const itemsMinor = total(
    inCurrency.flatMap(({ lines }) => lines.map(({ grossMinor }) => grossMinor)),
  );
  const subtotalMinor = total(inCurrency.map((bill) => bill.subtotalMinor));
  return {
    currency,
    itemsMinor,
    discountMinor: itemsMinor - subtotalMinor,
    subtotalMinor,
    serviceMinor: total(inCurrency.map((bill) => bill.serviceMinor)),
    addedTaxMinor: total(inCurrency.map((bill) => (bill.taxInclusive ? 0 : bill.taxMinor))),
    totalMinor: total(inCurrency.map((bill) => bill.totalMinor)),
    paidMinor: total(counted.map(({ amountMinor }) => amountMinor)),
    returnedMinor: total(inCurrency.map((bill) => bill.overpaidMinor)),
    unsettledMinor: total(inCurrency.map((bill) => bill.dueMinor)),
    unsettledTables: inCurrency.filter(({ dueMinor }) => dueMinor > 0).length,
    tipMinor: total(counted.map(({ tipMinor }) => tipMinor)),
    methods: PAYMENT_CHOICES.map((method) => {
      const paid = counted.filter((payment) => paymentChoiceOf(payment.method) === method);
      return {
        method,
        payments: paid.length,
        amountMinor: total(paid.map(({ amountMinor }) => amountMinor)),
        tipMinor: total(paid.map(({ tipMinor }) => tipMinor)),
      };
    }).filter((entry) => entry.payments > 0),
    voidedDishesMinor: total(
      voidedLines
        .filter(({ sessionId }) => currencyOf(sessionId) === currency)
        .map(({ lineTotalMinor }) => lineTotalMinor),
    ),
    voidedPaymentsMinor: total(
      theirs.filter(({ voidedAt }) => voidedAt !== null).map(({ amountMinor }) => amountMinor),
    ),
  };
}

/**
 * The day's report. Tables closed with nothing on their bill (someone scanned and left) are not
 * counted as tables or covers; there is no money on them. Refuses, with a `RangeError`, a payment
 * or a line of a table that is not among the bills.
 */
export function dailyReport(input: DailyReportInput): DailyReport {
  const { date, timezone, bills, payments, voidedLines } = input;
  const currencies = new Map(bills.map(({ sessionId, bill }) => [sessionId, bill.currency]));
  const currencyOf = (sessionId: string): Currency => {
    const currency = currencies.get(sessionId);
    if (!currency) throw new RangeError(`Not a table of the day: ${sessionId}`);
    return currency;
  };
  const used = new Set<Currency>(currencies.values());
  const shown = used.size === 0 ? [input.currency] : CURRENCIES.filter((c) => used.has(c));
  const money = shown.map((currency) => moneyIn(currency, input, currencyOf));

  const served = bills.filter(({ bill }) => bill.lines.length > 0);
  const covers = total(served.map(({ bill }) => bill.people.length));
  const counted = payments.filter(({ voidedAt }) => voidedAt === null);
  const rates = [
    ...served.map(({ lbpRate }) => lbpRate),
    ...counted.flatMap(({ lbpRateUsed }) => lbpRateUsed ?? []),
  ];
  const { from, to } = businessDayRange(date, timezone);
  return {
    date,
    timezone,
    from: from.toISOString(),
    to: to.toISOString(),
    tables: served.length,
    covers,
    averagePeople: served.length === 0 ? 0 : Math.round((covers * 10) / served.length) / 10,
    dishesSold: total(bills.flatMap(({ dishes }) => dishes.map(({ quantity }) => quantity))),
    voidedDishes: total(voidedLines.map(({ quantity }) => quantity)),
    voidedPayments: payments.length - counted.length,
    money,
    cash: CURRENCIES.map((currency) => {
      const receivedMinor = total(counted.map(({ tendered }) => cashIn(tendered, currency)));
      const changeMinor = total(counted.map(({ changeGiven }) => cashIn(changeGiven, currency)));
      return { currency, receivedMinor, changeMinor, keptMinor: receivedMinor - changeMinor };
    }),
    lbpRates: [...new Set(rates)].sort((a, b) => a - b),
  };
}
