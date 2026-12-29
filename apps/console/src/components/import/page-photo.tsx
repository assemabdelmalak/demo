'use client';

import { FileSpreadsheet, ZoomIn, ZoomOut } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';

import { Alert, Button, cn } from '@radd/ui';

import { usePageLink } from './use-import-api';

import { type ImportPage } from '@/lib/menu-import';
import { formatNumber } from '@/lib/numbers';

/** How wide the picture is drawn, in widths of its frame. */
const ZOOMS = [1, 1.5, 2, 3, 4] as const;

/**
 * The picture of a menu's page, to compare its dishes with (P6-T03.b). It fills its frame's width and is
 * moved inside it by finger, wheel or the arrow keys; − and + draw it smaller and larger around the same
 * spot. It comes through a link that ends after some minutes, so one that fails is asked for again.
 */
export function PagePhoto({
  restaurantId,
  importId,
  page,
  name,
  className,
}: {
  restaurantId: string;
  importId: string;
  page: ImportPage;
  /** "Page 3". */
  name: string;
  className?: string;
}) {
  const t = useTranslations('imports.review.photo');
  const locale = useLocale();
  const link = usePageLink(restaurantId, importId, page.id, page.source === 'photo');
  const [step, setStep] = useState(0);
  const [broken, setBroken] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  /** The middle of what shows, as a part of the whole picture. */
  const middle = useRef({ x: 0.5, y: 0 });
  const zoom = ZOOMS[step] ?? 1;

  useLayoutEffect(() => {
    const box = frame.current;
    if (!box) return;
    box.scrollLeft = middle.current.x * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = middle.current.y * box.scrollHeight - box.clientHeight / 2;
  }, [zoom]);

  if (page.source === 'table') {
    return (
      <p
        className={cn(
          'flex items-center gap-2 rounded-card border border-border bg-card p-3 text-small',
          className,
        )}
      >
        <FileSpreadsheet aria-hidden="true" className="size-5 shrink-0 text-muted" />
        {t('table')}
      </p>
    );
  }

  const zoomTo = (next: number) => {
    const box = frame.current;
    if (box) {
      middle.current = {
        x: (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth,
        y: (box.scrollTop + box.clientHeight / 2) / box.scrollHeight,
      };
    }
    setStep(next);
  };
  const failed = broken || link.isError;

  return (
    <div className={cn('relative', className)}>
      {failed ? (
        <Alert tone="info">
          <p>{t('failed')}</p>
          <Button
            size="sm"
            variant="secondary"
            className="mt-2"
            onClick={() => {
              setBroken(false);
              void link.refetch();
            }}
          >
            {t('retry')}
          </Button>
        </Alert>
      ) : (
        <>
          <div
            ref={frame}
            role="region"
            aria-label={t('frame', { page: name })}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- its content scrolls, so the keyboard must reach it (WCAG 2.1.1)
            tabIndex={0}
            // Left to right in both languages, so that the picture's left is the frame's.
            dir="ltr"
            className="max-h-[36dvh] min-h-24 overflow-auto overscroll-contain rounded-card border border-border bg-line/40 lg:max-h-[calc(100dvh-6rem)]"
          >
            {link.data ? (
              // eslint-disable-next-line @next/next/no-img-element -- a private picture behind a short-lived link: nothing may cache or resize it
              <img
                key={link.data}
                src={link.data}
                alt={t('alt', { page: name })}
                width={page.width ?? undefined}
                height={page.height ?? undefined}
                className="h-auto max-w-none"
                style={{ width: `${String(zoom * 100)}%` }}
                onError={() => {
                  setBroken(true);
                }}
              />
            ) : (
              <p role="status" className="p-3 text-small" dir="auto">
                {t('loading')}
              </p>
            )}
          </div>
          <div
            role="group"
            aria-label={t('zoom')}
            className="absolute end-3 bottom-3 flex items-center rounded-button border border-border bg-surface shadow-lg"
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('out')}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={step === 0}
              onClick={() => {
                if (step > 0) zoomTo(step - 1);
              }}
            >
              <ZoomOut aria-hidden="true" />
            </Button>
            <span className="min-w-12 text-center text-caption tabular-nums" aria-live="polite">
              {t('percent', { percent: formatNumber(zoom * 100, locale) })}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('in')}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={step === ZOOMS.length - 1}
              onClick={() => {
                if (step < ZOOMS.length - 1) zoomTo(step + 1);
              }}
            >
              <ZoomIn aria-hidden="true" />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
