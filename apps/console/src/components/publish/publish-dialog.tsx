'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { type Currency, formatMoney, type Locale } from '@radd/shared';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  useToast,
} from '@radd/ui';

import { draftSummaryKey, refreshPublishing, usePublishMenu } from './use-publish-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { consoleLocale } from '@/lib/allergens';
import { type Failure } from '@/lib/auth-errors';
import { localizedName } from '@/lib/menu-categories';
import {
  diffIsEmpty,
  draftIsEmpty,
  type MenuDiff,
  type MenuDraftSummary,
  type PublishRefusal,
  publishRefusal,
} from '@/lib/publish';

/** Entries shown per list before "and N more", so the dialog stays readable on a phone. */
const SHOWN = 5;

/**
 * The Publish dialog (P2-T08.b, ADR-041): what diners will get, the warnings of ALLERGEN_SAFETY
 * §3.9 (unconfirmed allergens, missing names) and what changes since the live version. Publishing
 * with warnings is allowed; an empty menu and an unchanged one are refused with their own words.
 */
export function PublishDialog({
  open,
  onClose,
  restaurantId,
  summary,
  currency,
  defaultLocale,
}: {
  open: boolean;
  onClose: () => void;
  restaurantId: string;
  summary: MenuDraftSummary;
  currency: Currency;
  defaultLocale: Locale;
}) {
  const t = useTranslations('publish.dialog');
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const publish = usePublishMenu(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [refusal, setRefusal] = useState<PublishRefusal | null>(null);
  const first = summary.current === null;
  const empty = draftIsEmpty(summary);
  const { stats, diff } = summary.draft;

  // What the dialog shows is read again on opening: another tab or person may have changed it.
  useEffect(() => {
    if (open) void queryClient.invalidateQueries({ queryKey: draftSummaryKey(restaurantId) });
  }, [open, queryClient, restaurantId]);

  const close = () => {
    setFailure(null);
    setRefusal(null);
    onClose();
  };

  const submit = async () => {
    if (pending || empty) return;
    setPending(true);
    setFailure(null);
    setRefusal(null);
    const result = await publish({ snapshotHash: summary.draft.snapshotHash });
    setPending(false);
    if (result.ok) {
      toast({ title: t('published', { version: result.data.version.version }), tone: 'success' });
      await refreshPublishing(queryClient, restaurantId);
      close();
      return;
    }
    if (signedOut(result.failure)) return;
    const reason = publishRefusal(result.failure);
    if (reason) {
      setRefusal(reason);
      await refreshPublishing(queryClient, restaurantId);
      return;
    }
    setFailure(result.failure);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent>
        <DialogTitle>{first ? t('titleFirst') : t('title')}</DialogTitle>
        <DialogDescription>{first ? t('introFirst') : t('intro')}</DialogDescription>
        {empty ? (
          <Alert tone="danger">{t('empty')}</Alert>
        ) : (
          <>
            <p className="text-body">
              {t('summary', { items: stats.items, categories: stats.categories })}
            </p>
            {stats.unconfirmedAllergenItems > 0 ? (
              <Alert tone="danger" data-testid="unconfirmed-warning">
                {t('unconfirmed', { count: stats.unconfirmedAllergenItems })}
              </Alert>
            ) : null}
            {stats.missingTranslations > 0 ? (
              <Alert tone="info">
                {t('missingTranslations', { count: stats.missingTranslations })}
              </Alert>
            ) : null}
            <RequiredChoiceSoldOut
              dishes={summary.draft.requiredChoiceSoldOut}
              defaultLocale={defaultLocale}
            />
            {first ? null : (
              <Changes diff={diff} currency={currency} defaultLocale={defaultLocale} />
            )}
          </>
        )}
        {refusal ? <Alert tone="danger">{t(refusal)}</Alert> : null}
        <FailureAlert failure={failure} />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={pending || empty}
            onClick={() => void submit()}
          >
            {pending ? t('working') : t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dishes diners cannot order now because a required choice has no option left (P4-T09.c,
 * ADR-052). Publishing does not change it, since an 86 is live; the dialog says so because this
 * is the moment an owner checks what diners get.
 */
function RequiredChoiceSoldOut({
  dishes,
  defaultLocale,
}: {
  dishes: MenuDraftSummary['draft']['requiredChoiceSoldOut'];
  defaultLocale: Locale;
}) {
  const t = useTranslations('publish.dialog');
  const uiLanguage = useLocale();
  if (dishes.length === 0) return null;
  const name = (text: Partial<Record<string, string>>) =>
    localizedName(text, uiLanguage, defaultLocale);
  const list = new Intl.ListFormat(uiLanguage, { style: 'narrow', type: 'unit' });
  const shown = dishes.slice(0, SHOWN);
  const rest = dishes.length - shown.length;
  return (
    <Alert tone="danger" data-testid="required-choice-warning">
      <p>{t('requiredChoiceSoldOut', { count: dishes.length })}</p>
      <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
        {shown.map((dish) => (
          <li key={dish.id}>
            <bdi>
              {t('requiredChoiceDish', {
                dish: name(dish.name),
                groups: list.format(dish.groups.map((group) => name(group.name))),
              })}
            </bdi>
          </li>
        ))}
        {rest > 0 ? <li className="list-none">{t('more', { count: rest })}</li> : null}
      </ul>
    </Alert>
  );
}

function Changes({
  diff,
  currency,
  defaultLocale,
}: {
  diff: MenuDiff;
  currency: Currency;
  defaultLocale: Locale;
}) {
  const t = useTranslations('publish.dialog');
  const layouts = useTranslations('settings.layout.layouts');
  const uiLanguage = useLocale();
  const locale = consoleLocale(uiLanguage);
  const name = (text: Partial<Record<string, string>>) =>
    localizedName(text, uiLanguage, defaultLocale);
  const money = (minor: number) => formatMoney(minor, currency, locale);

  if (diffIsEmpty(diff)) return <p className="text-small text-muted">{t('otherChanges')}</p>;
  return (
    <section className="flex flex-col gap-3" aria-label={t('changesTitle')}>
      <h3 className="text-body font-semibold">{t('changesTitle')}</h3>
      <ChangeList
        title={t('layout')}
        entries={
          diff.layout
            ? [
                {
                  id: 'layout',
                  text: t('layoutChange', {
                    from: layouts(diff.layout.from),
                    to: layouts(diff.layout.to),
                  }),
                },
              ]
            : []
        }
      />
      <ChangeList
        title={t('added')}
        entries={diff.added.map((entry) => ({ id: entry.id, text: name(entry.name) }))}
      />
      <ChangeList
        title={t('removed')}
        entries={diff.removed.map((entry) => ({ id: entry.id, text: name(entry.name) }))}
      />
      <ChangeList
        title={t('prices')}
        entries={diff.priceChanges.map((entry) => ({
          id: `${entry.id}:${entry.variantId ?? ''}`,
          text: t('priceChange', {
            name: entry.variantName
              ? t('variantName', { dish: name(entry.name), size: name(entry.variantName) })
              : name(entry.name),
            from: money(entry.from),
            to: money(entry.to),
          }),
        }))}
      />
      <p className="text-small text-muted">{t('otherChangesToo')}</p>
    </section>
  );
}

function ChangeList({
  title,
  entries,
}: {
  title: string;
  entries: { id: string; text: string }[];
}) {
  const t = useTranslations('publish.dialog');
  if (entries.length === 0) return null;
  const shown = entries.slice(0, SHOWN);
  const rest = entries.length - shown.length;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-small font-semibold">{title}</h4>
      <ul className="flex list-disc flex-col gap-1 ps-5 text-small">
        {shown.map((entry) => (
          <li key={entry.id}>
            <bdi>{entry.text}</bdi>
          </li>
        ))}
        {rest > 0 ? <li className="list-none text-muted">{t('more', { count: rest })}</li> : null}
      </ul>
    </div>
  );
}
