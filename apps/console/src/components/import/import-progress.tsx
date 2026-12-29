'use client';

import { Check, Clock, FileSpreadsheet, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type RefObject } from 'react';

import { Alert, Button, cn } from '@radd/ui';

import { usePageName } from './page-list';
import { ProgressBar } from './progress-bar';

import { importStage, type ImportPage, isAboutImport, type MenuImport } from '@/lib/menu-import';
import { formatNumber } from '@/lib/numbers';
import { useStaffSocket } from '@/lib/use-staff-socket';

/**
 * An import that is being read (P6-T03.a): page by page, live. The `/staff` channel says when a page is
 * read; the page then asks the API, and asks by itself every few seconds too, so a lost event or connection
 * only makes it slower (CLAUDE §3.6).
 */
export function ImportProgress({
  restaurantId,
  current,
  apiUrl,
  refresh,
  unreachable,
  headingRef,
}: {
  restaurantId: string;
  current: MenuImport;
  apiUrl: string;
  refresh: () => Promise<void>;
  /** The last look at the import got no answer. */
  unreachable: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('imports');
  const locale = useLocale();
  const { pagesDone, pagesTotal } = current.progress;
  const live = useStaffSocket({
    apiUrl,
    restaurantId,
    pinSession: false,
    onEvent: (type, envelope) => {
      if (isAboutImport(type, envelope.payload, current.id)) void refresh();
    },
    resync: refresh,
  });

  return (
    <section
      aria-labelledby="import-working"
      className="flex flex-col gap-4"
      data-testid="import-progress"
      data-live={live.status.state}
    >
      <h2
        id="import-working"
        ref={headingRef}
        tabIndex={-1}
        className="text-body font-semibold outline-none"
      >
        {t('progress.working')}
      </h2>
      <div className="flex flex-col gap-2">
        <p role="status" className="text-small">
          {t(`stage.${importStage(current)}`)}{' '}
          {t('progress.count', {
            done: formatNumber(pagesDone, locale),
            total: formatNumber(pagesTotal, locale),
          })}
        </p>
        <ProgressBar
          label={t('progress.progressLabel')}
          fraction={pagesTotal > 0 ? pagesDone / pagesTotal : 0}
        />
        <p className="text-small text-muted">{t('progress.leave')}</p>
      </div>
      {unreachable ? <Alert tone="info">{t('progress.offline')}</Alert> : null}
      <PageStates pages={current.pages} />
    </section>
  );
}

/** An import whose pages were read: which could not be, and what to do about those. */
export function ImportRead({
  current,
  onReadAgain,
  readingAgain,
  message,
  headingRef,
}: {
  current: MenuImport;
  onReadAgain: (page: ImportPage) => void;
  readingAgain: boolean;
  message: string | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('imports');
  const failed = current.pages.filter(({ status }) => status === 'failed').length;
  return (
    <section
      aria-labelledby="import-read"
      className="flex flex-col gap-4"
      data-testid="import-read"
    >
      <h2
        id="import-read"
        ref={headingRef}
        tabIndex={-1}
        className="text-body font-semibold outline-none"
      >
        {t('progress.read')}
      </h2>
      <Alert tone="success">{t('progress.draft')}</Alert>
      {failed > 0 ? (
        <Alert tone="info">{t('progress.failedPages', { count: failed })}</Alert>
      ) : null}
      {message ? <Alert tone="danger">{message}</Alert> : null}
      <PageStates pages={current.pages} onReadAgain={onReadAgain} disabled={readingAgain} />
    </section>
  );
}

const ICONS = {
  queued: Clock,
  processing: LoaderCircle,
  done: Check,
  failed: TriangleAlert,
} as const;

function PageStates({
  pages,
  onReadAgain,
  disabled = false,
}: {
  pages: readonly ImportPage[];
  onReadAgain?: (page: ImportPage) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('imports');
  const nameFor = usePageName();
  return (
    <ol className="flex flex-col gap-2">
      {pages.map((page) => {
        const Icon = ICONS[page.status];
        const name = nameFor({ from: page.number, to: page.number });
        return (
          <li
            key={page.id}
            data-page-status={page.status}
            className="flex flex-col gap-2 rounded-card border border-border bg-card p-3"
          >
            <div className="flex items-start gap-3">
              <Icon
                aria-hidden="true"
                className={cn(
                  'mt-0.5 size-5 shrink-0 text-muted',
                  page.status === 'processing' && 'animate-spin motion-reduce:animate-none',
                  page.status === 'done' && 'text-success',
                  page.status === 'failed' && 'text-danger-text',
                )}
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold">{name}</span>
                {page.filename ? (
                  <span className="truncate text-caption text-muted">
                    <bdi>{page.filename}</bdi>
                  </span>
                ) : null}
                {page.source === 'table' ? (
                  <span className="inline-flex items-center gap-1 text-caption text-muted">
                    <FileSpreadsheet aria-hidden="true" className="size-3.5" />
                    {t('progress.table')}
                  </span>
                ) : null}
              </div>
              <span className="shrink-0 text-small">{t(`progress.status.${page.status}`)}</span>
            </div>
            {page.failure ? (
              <p className="text-small">
                {page.source === 'table' && page.failure === 'unreadable'
                  ? t('progress.tableUnreadable')
                  : t(`pageFailure.${page.failure}`)}
              </p>
            ) : null}
            {page.status === 'failed' && onReadAgain ? (
              <Button
                size="sm"
                variant="secondary"
                className="self-start"
                disabled={disabled}
                aria-label={t('progress.againName', { name })}
                onClick={() => {
                  onReadAgain(page);
                }}
              >
                {t('progress.again')}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
