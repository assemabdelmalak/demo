import { describe, expect, it } from 'vitest';

import { type DailyReport } from '@radd/shared';

import { dailyReportCsv, type ReportCsvPayment } from './report-csv';

const SESSION = '01900000-0000-7000-8000-000000000001';

const report: DailyReport = {
  date: '2026-12-24',
  timezone: 'Asia/Beirut',
  from: '2026-12-24T03:00:00.000Z',
  to: '2026-12-25T03:00:00.000Z',
  tables: 2,
  covers: 5,
  averagePeople: 2.5,
  dishesSold: 9,
  voidedDishes: 1,
  voidedPayments: 1,
  money: [
    {
      currency: 'USD',
      itemsMinor: 5_000,
      discountMinor: 500,
      subtotalMinor: 4_500,
      serviceMinor: 450,
      addedTaxMinor: 0,
      totalMinor: 4_950,
      paidMinor: 4_250,
      returnedMinor: 0,
      unsettledMinor: 700,
      unsettledTables: 1,
      tipMinor: 100,
      methods: [
        { method: 'cash', payments: 1, amountMinor: 1_283, tipMinor: 100 },
        { method: 'whish', payments: 1, amountMinor: 2_967, tipMinor: 0 },
      ],
      voidedDishesMinor: 400,
      voidedPaymentsMinor: 900,
    },
  ],
  cash: [
    { currency: 'USD', receivedMinor: 2_000, changeMinor: 600, keptMinor: 1_400 },
    { currency: 'LBP', receivedMinor: 0, changeMinor: 15_000, keptMinor: -15_000 },
  ],
  lbpRates: [89_500],
};

const payment = (input: Partial<ReportCsvPayment> = {}): ReportCsvPayment => ({
  sessionId: SESSION,
  table: '5',
  method: 'whish',
  amountMinor: 2_967,
  tipMinor: 0,
  tendered: null,
  changeGiven: null,
  lbpRateUsed: 89_500,
  recordedAt: new Date('2026-12-24T22:30:00.000Z'),
  voidedAt: null,
  ...input,
});

const rows = (payments: ReportCsvPayment[]) =>
  dailyReportCsv(report, payments, () => 'USD').split('\r\n');

describe('dailyReportCsv (P5-T05.a, ADR-074)', () => {
  it('has a row for each payment, at the restaurant’s own time, then the totals', () => {
    const lines = rows([
      payment({
        method: 'cash_usd',
        amountMinor: 1_283,
        tipMinor: 100,
        tendered: [{ currency: 'USD', amount: 2_000 }],
        changeGiven: [
          { currency: 'USD', amount: 600 },
          { currency: 'LBP', amount: 15_000 },
        ],
      }),
      payment(),
      payment({ amountMinor: 900, voidedAt: new Date('2026-12-24T22:40:00.000Z') }),
    ]);
    expect(lines.slice(0, 6)).toEqual([
      '\uFEFFrecorded_at,table,method,currency,amount_minor,tip_minor,cash_usd_minor,cash_lbp_minor,lbp_rate,voided',
      '2026-12-25 00:30,5,cash,USD,1283,100,1400,-15000,89500,no',
      '2026-12-25 00:30,5,whish,USD,2967,0,,,89500,no',
      '2026-12-25 00:30,5,whish,USD,900,0,,,89500,yes',
      '',
      'total,value,currency',
    ]);
    for (const total of [
      'date,2026-12-24,',
      'average_people,2.5,',
      'total_minor,4950,USD',
      'unsettled_minor,700,USD',
      'paid_cash_minor,1283,USD',
      'paid_whish_minor,2967,USD',
      'cash_kept_minor,1400,USD',
      'cash_kept_minor,-15000,LBP',
      'lbp_per_usd,89500,LBP',
    ]) {
      expect(lines).toContain(total);
    }
    expect(lines.at(-1)).toBe('');
  });

  it('keeps a table’s label one cell of text, whatever is in it', () => {
    const label = (table: string) => rows([payment({ table })])[1];
    expect(label('شرفة 3')).toContain(',شرفة 3,');
    expect(label('Terrace, "big"')).toContain(',"Terrace, ""big""",');
    // A spreadsheet would run these.
    expect(label('=1+1')).toContain(",'=1+1,");
    expect(label('@SUM(A1)')).toContain(",'@SUM(A1),");
    expect(label('-5')).toContain(",'-5,");
    // Where a computer's lists are split by semicolons (French settings), so is a CSV file: what
    // comes after one would start a cell of its own (security review of Phase 5, L3).
    expect(label('A;=1+1')).toContain(",A;'=1+1,");
    expect(label('A; @SUM(A1);-5')).toContain(",A; '@SUM(A1);'-5,");
    expect(label('A;B-5')).toContain(',A;B-5,');
    expect(label('\uFF1D1+1')).toContain(",'\uFF1D1+1,");
  });
});
