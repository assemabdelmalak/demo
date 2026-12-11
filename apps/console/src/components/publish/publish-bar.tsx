'use client';

import { CircleCheck, CircleDot, History, Eye } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { type Currency, type Locale } from '@radd/shared';
import { Alert, Button } from '@radd/ui';

import { PreviewDialog } from './preview-dialog';
import { PublishDialog } from './publish-dialog';
import { PublishingSheet } from './publishing-sheet';
import { useDraftSummary } from './use-publish-api';

import { barState, canPublish, type MenuDraftSummary } from '@/lib/publish';

export interface PublishBarProps {
  restaurantId: string;
  /** `GET …/menu/draft` as the page loaded it; the bar keeps it current. */
  initial: MenuDraftSummary;
  currency: Currency;
  defaultLocale: Locale;
  timeZone: string;
  /** The diner app's origin, for preview links. */
  dinerPublicUrl: string;
}

/**
 * The publish bar (P2-T08.b, ADR-041): which version diners see and whether the draft differs,
 * with Preview, Publish and the versions and links. Publish is greyed out when there is nothing
 * to publish (the owner's decision); the API refuses it anyway (`409 NOTHING_TO_PUBLISH`).
 */
export function PublishBar({
  restaurantId,
  initial,
  currency,
  defaultLocale,
  timeZone,
  dinerPublicUrl,
}: PublishBarProps) {
  const t = useTranslations('publish');
  const summary = useDraftSummary(restaurantId, initial);
  const current = summary.data;
  const state = barState(current);
  const publishable = canPublish(current);
  const [dialog, setDialog] = useState<'publish' | 'preview' | 'sheet' | null>(null);

  return (
    <section
      aria-label={t('region')}
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
      data-testid="publish-bar"
    >
      <p className="flex items-start gap-2 text-body" role="status">
        {state.kind === 'upToDate' ? (
          <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
        ) : (
          <CircleDot aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning" />
        )}
        <span>{state.kind === 'never' ? t('state.never') : t(`state.${state.kind}`, state)}</span>
      </p>
      {current.restaurantStatus === 'suspended' ? (
        <Alert tone="info">{t('suspended')}</Alert>
      ) : null}
      {summary.isError ? <Alert tone="danger">{t('checkFailed')}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={!publishable}
          onClick={() => {
            if (publishable) setDialog('publish');
          }}
        >
          {publishable ? t('publish') : t('nothingToPublish')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setDialog('preview');
          }}
        >
          <Eye aria-hidden="true" />
          {t('preview')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setDialog('sheet');
          }}
        >
          <History aria-hidden="true" />
          {t('history')}
        </Button>
      </div>
      <PublishDialog
        open={dialog === 'publish'}
        onClose={() => {
          setDialog(null);
        }}
        restaurantId={restaurantId}
        summary={current}
        currency={currency}
        defaultLocale={defaultLocale}
      />
      <PreviewDialog
        open={dialog === 'preview'}
        onClose={() => {
          setDialog(null);
        }}
        restaurantId={restaurantId}
        snapshotHash={current.draft.snapshotHash}
        timeZone={timeZone}
        dinerPublicUrl={dinerPublicUrl}
      />
      <PublishingSheet
        open={dialog === 'sheet'}
        onClose={() => {
          setDialog(null);
        }}
        restaurantId={restaurantId}
        timeZone={timeZone}
      />
    </section>
  );
}
