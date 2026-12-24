import { Injectable } from '@nestjs/common';

import {
  listClosedBills,
  listPaymentsOfSessions,
  listVoidedLines,
  readReportSettings,
  type ReportPaymentRow,
} from '@radd/db';
import {
  assertCan,
  type BillDocument,
  businessDayOf,
  businessDayRange,
  type DailyReport,
  dailyReport,
  type MemberActor,
} from '@radd/shared';

import { scopeTx } from './billing.service';
import { dailyReportCsv } from './report-csv';

interface Day {
  report: DailyReport;
  bills: BillDocument[];
  payments: ReportPaymentRow[];
}

/**
 * The daily report (P5-T05.a, ADR-074), for owners and managers (`reports.read`): the tables that
 * closed between 05:00 and 05:00 on the restaurant's clock, with all their payments. It reads the
 * bills kept at the close and works none out again.
 */
@Injectable()
export class ReportsService {
  /** `GET …/reports/daily`: a day's totals; the business day it is now without `date`. */
  async daily(
    actor: MemberActor,
    restaurantId: string,
    date?: string,
    now = new Date(),
  ): Promise<DailyReport> {
    return (await this.read(actor, restaurantId, date, now)).report;
  }

  /** `GET …/reports/daily.csv`: the same day, payment by payment, with its totals. */
  async dailyCsv(
    actor: MemberActor,
    restaurantId: string,
    date?: string,
    now = new Date(),
  ): Promise<{ csv: string; date: string }> {
    const { report, bills, payments } = await this.read(actor, restaurantId, date, now);
    const byId = new Map(bills.map((document) => [document.sessionId, document]));
    const billOf = (sessionId: string): BillDocument => {
      const document = byId.get(sessionId);
      if (!document) throw new Error('a payment of a table that is not in the day');
      return document;
    };
    const csv = dailyReportCsv(
      report,
      payments.map((payment) => ({ ...payment, table: billOf(payment.sessionId).table.label })),
      (sessionId) => billOf(sessionId).bill.currency,
    );
    return { csv, date: report.date };
  }

  private async read(
    actor: MemberActor,
    restaurantId: string,
    asked: string | undefined,
    now: Date,
  ): Promise<Day> {
    assertCan(actor, 'reports.read');
    const tx = scopeTx();
    const { timezone, currency } = await readReportSettings(tx, restaurantId);
    const date = asked ?? businessDayOf(now, timezone);
    const bills = await listClosedBills(tx, restaurantId, businessDayRange(date, timezone));
    const sessionIds = bills.map(({ sessionId }) => sessionId);
    const payments = await listPaymentsOfSessions(tx, sessionIds);
    const voidedLines = await listVoidedLines(tx, sessionIds);
    const report = dailyReport({ date, timezone, currency, bills, payments, voidedLines });
    return { report, bills, payments };
  }
}
