'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { type SessionItemView } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { formatPrice } from '@radd/shared/money';
import { Button, Price } from '@radd/ui';

import { type TableOrderInfo } from '@/components/table-join';
import { draftDetails, draftUnavailable, myDrafts, type Unavailable } from '@/lib/dish-order';
import { pickText } from '@/lib/preview';
import { tableOrder, type TableOrderHandle, useTableOrder } from '@/lib/table-order';

/**
 * "My order" (P4-T05.b, GROUP_ORDERING §5): the lines this phone added and has not sent yet, each
 * with what was chosen, its price, **Change** (the dish sheet again, starting from the line) and
 * **Remove**. A line whose dish or option the kitchen switched off since shows "No longer
 * available" (GO §5.4), worked out from the page's live availability, which the menu's live
 * updates refresh. The table's own sheet with everyone's lines and the send button comes with
 * P4-T07; until then this list is where a diner sees their order.
 */
export function MyDrafts({ handle, order }: { handle: TableOrderHandle; order: TableOrderInfo }) {
  const t = useTranslations('table.drafts');
  const locale = useLocale() as Locale;
  const { notice } = useTableOrder();
  // Only what changes while this list is on screen is announced, not a change from before.
  const [firstSerial] = useState(() => tableOrder.get().notice?.serial ?? 0);
  const drafts = myDrafts(handle.state);
  const unavailable: Unavailable = {
    itemIds: new Set(order.unavailableItemIds),
    optionIds: new Set(order.unavailableOptionIds),
  };
  const announced = notice && notice.serial > firstSerial ? notice : null;

  return (
    <>
      {/* Outside the list, so "removed" is still heard when the last line goes. */}
      <p role="status" className="sr-only" data-testid="draft-notice">
        {announced ? t(announced.kind, { name: announced.name }) : ''}
      </p>
      <section
        aria-labelledby="my-drafts-title"
        className="flex flex-col gap-2"
        data-testid="my-drafts"
        hidden={drafts.length === 0}
      >
        <h2 id="my-drafts-title" className="text-body font-semibold">
          {t('title')}
        </h2>
        <ul className="flex flex-col divide-y divide-line rounded-image border border-line">
          {drafts.map((item) => (
            <DraftLine
              key={item.id}
              item={item}
              handle={handle}
              order={order}
              locale={locale}
              unavailable={draftUnavailable(item, unavailable)}
            />
          ))}
        </ul>
      </section>
    </>
  );
}

function DraftLine({
  item,
  handle,
  order,
  locale,
  unavailable,
}: {
  item: SessionItemView;
  handle: TableOrderHandle;
  order: TableOrderInfo;
  locale: Locale;
  unavailable: boolean;
}) {
  const t = useTranslations('table.drafts');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'removeFailed' | 'gone' | null>(null);
  const name = pickText(item.name, locale, order.defaultLocale);
  const details = draftDetails(item, locale, order.defaultLocale, (ingredient) =>
    t('without', { name: ingredient }),
  );
  const price = formatPrice(item.lineTotalMinor, order.currency, order.lbpRate, locale);
  const remove = async () => {
    setBusy(true);
    setFailure(null);
    const answer = await handle.remove(item.id);
    if (answer.ok) {
      tableOrder.announce('removed', name);
      return;
    }
    setBusy(false);
    setFailure(answer.problem === 'ITEM_NOT_DRAFT' ? 'gone' : 'removeFailed');
  };

  return (
    <li
      className="flex flex-col gap-2 p-3"
      data-testid="draft-line"
      data-item-id={item.id}
      data-unavailable={unavailable ? 'true' : 'false'}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-body font-semibold">
            <span className="tabular-nums" data-testid="draft-quantity">
              {t('quantity', { count: String(item.quantity) })}
            </span>{' '}
            <bdi data-testid="draft-name">{name}</bdi>
          </p>
          {details.length > 0 ? (
            <p className="text-small text-muted" data-testid="draft-details">
              {details.join(' · ')}
            </p>
          ) : null}
          {unavailable ? (
            <p className="flex flex-col gap-0.5" data-testid="draft-unavailable">
              <span className="inline-flex w-fit items-center rounded-chip border border-line px-2 py-0.5 text-caption font-semibold text-ink">
                {t('unavailable')}
              </span>
              <span className="text-caption text-muted">{t('unavailableHint')}</span>
            </p>
          ) : null}
        </div>
        <Price primary={price.primary} secondary={price.secondary} />
      </div>
      <div className="flex gap-2">
        <Button asChild size="sm" variant="secondary">
          <Link
            href={`/r/${encodeURIComponent(order.slug)}/d/${encodeURIComponent(item.menuItemId)}?item=${encodeURIComponent(item.id)}`}
            data-testid="draft-change"
            aria-label={t('changeLabel', { name })}
          >
            {t('change')}
          </Link>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          data-testid="draft-remove"
          aria-label={t('removeLabel', { name })}
          onClick={() => void remove()}
        >
          {t('remove')}
        </Button>
      </div>
      {failure ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {t(failure)}
        </p>
      ) : null}
    </li>
  );
}
