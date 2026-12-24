import { type Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { loadEnv } from '@radd/config/env';
import { receiptUrl } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Button, Price, StatusChip, ThemeProvider } from '@radd/ui';

import { LanguageSwitch } from '@/components/language-switch';
import { BILL_STATUS_TONES } from '@/lib/bill-status';
import { priceText, type ReceiptView, receiptView, whatsAppShareUrl } from '@/lib/receipt';
import { getReceipt } from '@/lib/receipt-data.server';

/** Read on every visit: it changes until the table closes, and nothing may keep it (ADR-073). */
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const receipt = await getReceipt(token);
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('receipt');
  return {
    title: receipt
      ? t('pageTitle', { restaurant: receiptView(receipt, locale).restaurant })
      : t('title'),
    description: t('description'),
    // The address is the key: no search engine keeps the page, no link passes it on
    // (next.config.ts also sends both as headers).
    robots: { index: false, follow: false, nocache: true },
    referrer: 'no-referrer',
  };
}

/**
 * One person's receipt (P5-T04.b, ADR-073, UX §6.6), in the reader's language: their dishes and
 * parts of dishes, the sums, the total in both currencies and how it was settled, with **Share on
 * WhatsApp**. Whoever holds the link may read it, so it carries nobody else's dishes and no tax
 * wording (the owner, 2026-12-23). It is all rendered here: it needs no JavaScript.
 */
export default async function ReceiptPage({ params }: Props) {
  const { token } = await params;
  const receipt = await getReceipt(token);
  if (!receipt) notFound();
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('receipt');
  const view = receiptView(receipt, locale);
  const status =
    view.status === 'covered_by' && view.coveredBy !== ''
      ? t('status.coveredBy', { names: view.coveredBy })
      : t(`status.${view.status}`);
  const share = whatsAppShareUrl(
    [
      t('share.summary', { restaurant: view.restaurant, when: view.when }),
      t('share.person', { name: view.displayName, total: priceText(view.total), status }),
    ],
    receiptUrl(loadEnv('diner').DINER_PUBLIC_URL, token),
  );

  return (
    <ThemeProvider className="min-h-dvh bg-surface text-ink">
      <header className="flex justify-end px-4 py-3">
        <LanguageSwitch />
      </header>
      <main
        className="mx-auto flex max-w-md flex-col gap-4 px-4 pb-10"
        data-testid="receipt"
        data-final={view.isFinal ? 'true' : 'false'}
        data-status={view.status}
      >
        <div className="flex flex-col gap-1">
          <p className="text-small text-muted">{t('title')}</p>
          <h1 className="text-title font-semibold">
            <bdi>{view.restaurant}</bdi>
          </h1>
          <p className="text-small text-muted">
            <bdi>{t('table', { label: view.tableLabel })}</bdi> · <bdi>{view.when}</bdi>
          </p>
        </div>
        {view.isFinal ? null : (
          <p
            className="rounded-image border border-line p-3 text-small"
            data-testid="receipt-still-open"
          >
            {t('stillOpen')}
          </p>
        )}
        <section
          aria-labelledby="receipt-person"
          className="flex flex-col gap-3 rounded-image border border-line p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="receipt-person" className="min-w-0 flex-1 text-body font-semibold">
              <bdi data-testid="receipt-name">{view.displayName}</bdi>
            </h2>
            <StatusChip tone={BILL_STATUS_TONES[view.status]} data-testid="receipt-status">
              {status}
            </StatusChip>
          </div>
          <Lines view={view} />
          <div className="flex items-start justify-between gap-3 border-t border-line pt-3">
            <span className="flex flex-col">
              <span className="text-body font-semibold">{t(view.byPerson ? 'total' : 'part')}</span>
              {view.paidAndLeft ? (
                <span className="text-caption text-muted" data-testid="receipt-left">
                  {t('paidAndLeft', view.paidAndLeft)}
                </span>
              ) : null}
            </span>
            <Price {...view.total} className="text-title" data-testid="receipt-total" />
          </div>
          {view.rate ? (
            <p className="text-caption text-muted">{t('rate', { rate: view.rate })}</p>
          ) : null}
        </section>
        <div className="flex flex-col gap-2">
          <Button asChild>
            <a
              href={share}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="receipt-share-whatsapp"
            >
              {t('share.button')}
            </a>
          </Button>
          <p className="text-caption text-muted">{t('share.note')}</p>
        </div>
      </main>
    </ThemeProvider>
  );
}

/** What they had, and what comes on top of it before the total. */
async function Lines({ view: { lines, sums } }: { view: ReceiptView }) {
  const t = await getTranslations('receipt');
  if (lines.length === 0) return null;
  return (
    <>
      <ul className="flex flex-col gap-2 text-small">
        {lines.map((line, index) => (
          <li
            key={index}
            className="flex items-baseline justify-between gap-3"
            data-testid="receipt-line"
          >
            <span className="flex min-w-0 flex-col">
              <span>
                {line.part ? (
                  <>
                    <bdi dir="ltr" className="font-semibold">
                      {line.part}
                    </bdi>{' '}
                  </>
                ) : null}
                <span className="tabular-nums">
                  {t('quantity', { count: String(line.quantity) })}
                </span>{' '}
                <bdi>{line.name}</bdi>
              </span>
              {line.details.length > 0 ? (
                <span className="text-caption text-muted">{line.details.join(' · ')}</span>
              ) : null}
            </span>
            <bdi className="shrink-0 tabular-nums">{line.amount}</bdi>
          </li>
        ))}
      </ul>
      {sums.length > 0 ? (
        <dl
          className="flex flex-col gap-1 border-t border-line pt-2 text-small text-muted"
          data-testid="receipt-sums"
        >
          {sums.map(({ kind, amount }) => (
            <div key={kind} className="flex items-baseline justify-between gap-3">
              <dt>{t(kind)}</dt>
              <dd>
                <bdi className="tabular-nums">{amount}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </>
  );
}
