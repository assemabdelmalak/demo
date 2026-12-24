import {
  cashKept,
  type DailyReport,
  localDateTime,
  paymentChoiceOf,
  type ReportPayment,
} from '@radd/shared';

/** A payment with the label of the table it was made at. */
export interface ReportCsvPayment extends ReportPayment {
  table: string;
}

type Cell = string | number | null;

/**
 * What a spreadsheet would run as a formula, at the start of a cell. A computer whose lists are split
 * by semicolons (French settings, common here) splits the file at those instead, so a cell can
 * start after one too. The wide signs count as the plain ones in some languages.
 */
const FORMULA_START = /(^|;)(?=\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|[\t\r])/g;

/**
 * One cell. A table's label is the restaurant's own text, so one that a spreadsheet would run as a
 * formula gets an apostrophe in front.
 */
function cell(value: Cell): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = value.replace(FORMULA_START, "$1'");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const PAYMENT_COLUMNS = [
  'recorded_at',
  'table',
  'method',
  'currency',
  'amount_minor',
  'tip_minor',
  'cash_usd_minor',
  'cash_lbp_minor',
  'lbp_rate',
  'voided',
];

/**
 * The day as a file for a spreadsheet (P5-T05.a, ADR-074): one row for each payment, voided ones
 * marked, then a block of totals. Amounts are whole minor units (cents, whole pounds) beside their
 * currency, times are the restaurant's own. Names, notes and references of nobody are in it.
 */
export function dailyReportCsv(
  report: DailyReport,
  payments: readonly ReportCsvPayment[],
  currencyOf: (sessionId: string) => string,
): string {
  const rows: Cell[][] = [
    PAYMENT_COLUMNS,
    ...payments.map((payment): Cell[] => {
      const method = paymentChoiceOf(payment.method);
      const isCash = method === 'cash';
      return [
        localDateTime(payment.recordedAt, report.timezone),
        payment.table,
        method,
        currencyOf(payment.sessionId),
        payment.amountMinor,
        payment.tipMinor,
        isCash ? cashKept(payment, 'USD') : null,
        isCash ? cashKept(payment, 'LBP') : null,
        payment.lbpRateUsed,
        payment.voidedAt === null ? 'no' : 'yes',
      ];
    }),
    [],
    ['total', 'value', 'currency'],
    ['date', report.date, null],
    ['tables', report.tables, null],
    ['covers', report.covers, null],
    ['average_people', report.averagePeople, null],
    ['dishes_sold', report.dishesSold, null],
    ['voided_dishes', report.voidedDishes, null],
    ['voided_payments', report.voidedPayments, null],
    ...report.money.flatMap((money): Cell[][] => [
      ['items_minor', money.itemsMinor, money.currency],
      ['discount_minor', money.discountMinor, money.currency],
      ['subtotal_minor', money.subtotalMinor, money.currency],
      ['service_minor', money.serviceMinor, money.currency],
      ['added_tax_minor', money.addedTaxMinor, money.currency],
      ['total_minor', money.totalMinor, money.currency],
      ['paid_minor', money.paidMinor, money.currency],
      ['returned_minor', money.returnedMinor, money.currency],
      ['unsettled_minor', money.unsettledMinor, money.currency],
      ['unsettled_tables', money.unsettledTables, money.currency],
      ['tip_minor', money.tipMinor, money.currency],
      ...money.methods.map((entry): Cell[] => [
        `paid_${entry.method}_minor`,
        entry.amountMinor,
        money.currency,
      ]),
      ['voided_dishes_minor', money.voidedDishesMinor, money.currency],
      ['voided_payments_minor', money.voidedPaymentsMinor, money.currency],
    ]),
    ...report.cash.map((drawer): Cell[] => ['cash_kept_minor', drawer.keptMinor, drawer.currency]),
    ...report.lbpRates.map((rate): Cell[] => ['lbp_per_usd', rate, 'LBP']),
  ];
  // The mark at the start makes Excel read Arabic table labels as UTF-8.
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
