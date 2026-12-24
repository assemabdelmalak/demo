import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode } from 'react';

import { formatLbpRate, formatMoney } from '@radd/shared';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@radd/ui';

import {
  type DailyReport,
  formatDay,
  isQuietDay,
  paymentCount,
  type ReportMoney,
  salesRows,
  usedDrawers,
  voidedRows,
} from '@/lib/daily-report';
import { formatDateTime, formatNumber } from '@/lib/numbers';

type Currency = ReportMoney['currency'];

/** A day's figures (P5-T05.b, ADR-074): the main ones as cards, the rest as small tables. */
export function DailyReportFigures({
  report,
  isLatest,
}: {
  report: DailyReport;
  /** The day it is now: tables are still open, so its figures are not the last word. */
  isLatest: boolean;
}) {
  const t = useTranslations('reports');
  const locale = useLocale();
  const drawers = usedDrawers(report);
  const voided = voidedRows(report);
  // The currency is named only on a day whose bills were in two.
  const severalCurrencies = report.money.length > 1;
  const returned = report.money.some(({ returnedMinor }) => returnedMinor > 0);

  return (
    <div className="flex flex-col gap-6" data-testid="daily-report" data-date={report.date}>
      <div className="flex flex-col gap-1">
        <h2 className="text-body font-semibold" data-testid="report-day">
          {formatDay(report.date, locale)}
        </h2>
        <p className="text-small text-muted">
          {t.rich('period', {
            from: formatDateTime(report.from, locale, report.timezone),
            to: formatDateTime(report.to, locale, report.timezone),
            bdi: (chunks) => <bdi>{chunks}</bdi>,
          })}
        </p>
        {isLatest ? (
          <p className="text-small text-ink" data-testid="report-so-far">
            {t('soFar')}
          </p>
        ) : null}
      </div>

      {isQuietDay(report) ? (
        <p className="text-body text-muted" data-testid="report-quiet">
          {t('quiet')}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="report-counts">
            <Figure name="tables">{formatNumber(report.tables, locale)}</Figure>
            <Figure name="covers">{formatNumber(report.covers, locale)}</Figure>
            <Figure name="average">{formatNumber(report.averagePeople, locale)}</Figure>
            <Figure name="dishes">{formatNumber(report.dishesSold, locale)}</Figure>
          </dl>
          {report.money.map((money) => (
            <MoneyFigures key={money.currency} money={money} named={severalCurrencies} />
          ))}
          {drawers.length > 0 ? (
            <Section title={t('cash.title')} note={t(returned ? 'cash.noteReturned' : 'cash.note')}>
              <Table aria-label={t('cash.title')} data-testid="report-cash">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('cash.currency')}</TableHead>
                    <TableHead className="text-end">{t('cash.received')}</TableHead>
                    <TableHead className="text-end">{t('cash.change')}</TableHead>
                    <TableHead className="text-end">{t('cash.kept')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {drawers.map(({ currency, receivedMinor, changeMinor, keptMinor }) => (
                    <TableRow key={currency} data-currency={currency}>
                      <RowName>{t(`currency.${currency}`)}</RowName>
                      <AmountCell minor={receivedMinor} currency={currency} />
                      <AmountCell minor={changeMinor} currency={currency} />
                      <AmountCell minor={keptMinor} currency={currency} strong />
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          ) : null}
          {voided.length > 0 ? (
            <Section title={t('voided.title')} note={t('voided.note')}>
              <Table aria-label={t('voided.title')} data-testid="report-voided">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('voided.what')}</TableHead>
                    <TableHead className="text-end">{t('voided.count')}</TableHead>
                    <TableHead className="text-end">{t('voided.amount')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {voided.map(({ key, count, amounts }) => (
                    <TableRow key={key} data-voided={key}>
                      <RowName>{t(`voided.${key}`)}</RowName>
                      <TableCell className="text-end tabular-nums">
                        {formatNumber(count, locale)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {amounts.map(({ currency, minor }) => (
                          <span key={currency} className="block whitespace-nowrap">
                            <Amount minor={minor} currency={currency} />
                          </span>
                        ))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          ) : null}
          {report.lbpRates.length > 0 ? (
            <p className="text-small text-muted" data-testid="report-rates">
              {t('rates', {
                count: report.lbpRates.length,
                rates: new Intl.ListFormat(locale).format(report.lbpRates.map(formatLbpRate)),
              })}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The bills of one currency: what they came to, what was paid of them, and how. */
function MoneyFigures({ money, named }: { money: ReportMoney; named: boolean }) {
  const t = useTranslations('reports');
  const tMethod = useTranslations('floor.bill.method');
  const locale = useLocale();
  const { currency } = money;
  const titled = (title: string) =>
    named ? t('inCurrency', { title, currency: t(`currency.${currency}`) }) : title;
  const sales = titled(t('sales.title'));
  const methods = titled(t('methods.title'));

  return (
    <div className="flex flex-col gap-6" data-testid="report-money" data-currency={currency}>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure name="total">
          <Amount minor={money.totalMinor} currency={currency} />
        </Figure>
        <Figure
          name="paid"
          note={
            money.returnedMinor > 0
              ? t.rich('figures.returned', {
                  amount: formatMoney(money.returnedMinor, currency, locale === 'ar' ? 'ar' : 'en'),
                  bdi: (chunks) => <bdi>{chunks}</bdi>,
                })
              : null
          }
        >
          <Amount minor={money.paidMinor} currency={currency} />
        </Figure>
        <Figure
          name="unsettled"
          note={
            money.unsettledTables > 0
              ? t('figures.unsettledTables', { count: money.unsettledTables })
              : null
          }
        >
          <Amount minor={money.unsettledMinor} currency={currency} />
        </Figure>
        <Figure name="tips">
          <Amount minor={money.tipMinor} currency={currency} />
        </Figure>
      </dl>

      <Section title={sales}>
        <Table aria-label={sales} data-testid="report-sales">
          <TableBody>
            {salesRows(money).map(({ key, minor }) => (
              <TableRow key={key} data-row={key}>
                <RowName>{t(`sales.${key}`)}</RowName>
                <AmountCell minor={minor} currency={currency} />
              </TableRow>
            ))}
            <TableRow data-row="total">
              <RowName strong>{t('sales.total')}</RowName>
              <AmountCell minor={money.totalMinor} currency={currency} strong />
            </TableRow>
          </TableBody>
        </Table>
      </Section>

      {money.methods.length > 0 ? (
        <Section title={methods}>
          <Table aria-label={methods} data-testid="report-methods">
            <TableHeader>
              <TableRow>
                <TableHead>{t('methods.method')}</TableHead>
                <TableHead className="text-end">{t('methods.payments')}</TableHead>
                <TableHead className="text-end">{t('methods.amount')}</TableHead>
                <TableHead className="text-end">{t('methods.tips')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {money.methods.map(({ method, payments, amountMinor, tipMinor }) => (
                <TableRow key={method} data-row={method}>
                  <RowName>{tMethod(method)}</RowName>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(payments, locale)}
                  </TableCell>
                  <AmountCell minor={amountMinor} currency={currency} />
                  <AmountCell minor={tipMinor} currency={currency} />
                </TableRow>
              ))}
              <TableRow data-row="total">
                <RowName strong>{t('methods.total')}</RowName>
                <TableCell className="text-end font-semibold tabular-nums">
                  {formatNumber(paymentCount(money), locale)}
                </TableCell>
                <AmountCell minor={money.paidMinor} currency={currency} strong />
                <AmountCell minor={money.tipMinor} currency={currency} strong />
              </TableRow>
            </TableBody>
          </Table>
        </Section>
      ) : null}
    </div>
  );
}

type FigureName =
  'tables' | 'covers' | 'average' | 'dishes' | 'total' | 'paid' | 'unsettled' | 'tips';

/** One main figure as a card. */
function Figure({
  name,
  note,
  children,
}: {
  name: FigureName;
  note?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('reports.figures');
  return (
    <div
      className="flex min-w-0 flex-col gap-1 rounded-sheet border border-border bg-card p-3"
      data-figure={name}
    >
      <dt className="text-small text-muted">{t(name)}</dt>
      <dd className="text-body font-semibold break-words tabular-nums" data-testid="figure-value">
        {children}
      </dd>
      {note ? <dd className="text-caption text-muted">{note}</dd> : null}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body font-semibold">{title}</h3>
      {children}
      {note ? <p className="text-small text-muted">{note}</p> : null}
    </section>
  );
}

function RowName({ strong = false, children }: { strong?: boolean; children: ReactNode }) {
  return (
    <TableHead scope="row" className={strong ? 'text-ink' : 'font-normal text-ink'}>
      {children}
    </TableHead>
  );
}

function AmountCell({
  minor,
  currency,
  strong = false,
}: {
  minor: number;
  currency: Currency;
  strong?: boolean;
}) {
  return (
    <TableCell
      className={`text-end whitespace-nowrap tabular-nums${strong ? ' font-semibold' : ''}`}
    >
      <Amount minor={minor} currency={currency} />
    </TableCell>
  );
}

/** An amount as every bill shows it, keeping its own order inside Arabic text. */
function Amount({ minor, currency }: { minor: number; currency: Currency }) {
  const locale = useLocale() === 'ar' ? 'ar' : 'en';
  return <bdi>{formatMoney(minor, currency, locale)}</bdi>;
}
