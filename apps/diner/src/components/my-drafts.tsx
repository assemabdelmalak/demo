'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { participantInitial, type SessionItemView, type SessionState } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { formatPrice } from '@radd/shared/money';
import { Button, Price } from '@radd/ui';

import { PersonDot, ShareSheet, type SharePerson } from '@/components/share-sheet';
import { type TableOrderInfo } from '@/components/table-join';
import { draftDetails, draftUnavailable, myDrafts, type Unavailable } from '@/lib/dish-order';
import { pickText } from '@/lib/preview';
import { partText, sharedWithMe } from '@/lib/share-draft';
import { tableOrder, type TableOrderHandle, useTableOrder } from '@/lib/table-order';

/**
 * "My order" (P4-T05.b, GROUP_ORDERING §5): the lines this phone added and has not sent yet, each
 * with what was chosen, its price, **Change** (the dish sheet again, starting from the line) and
 * **Remove**. A line whose dish or option the kitchen switched off since shows "No longer
 * available" (GO §5.4), worked out from the page's live availability, which the menu's live
 * updates refresh. Each line has **Share** (P4-T06, GROUP_ORDERING §5.2): the "Share with…"
 * sheet, and a shared line shows who shares it and the person's part ("⅓"). Lines that others
 * added and share with this person show under "Shared with you", to read only: a sharer cannot
 * leave a share. The table's own sheet with everyone's lines and the send button comes with
 * P4-T07; until then this list is where a diner sees their order.
 */
export function MyDrafts({ handle, order }: { handle: TableOrderHandle; order: TableOrderInfo }) {
  const t = useTranslations('table.drafts');
  const locale = useLocale() as Locale;
  const { notice } = useTableOrder();
  // Only what changes while this list is on screen is announced, not a change from before.
  const [firstSerial] = useState(() => tableOrder.get().notice?.serial ?? 0);
  const drafts = myDrafts(handle.state);
  const withMe = sharedWithMe(handle.state);
  const people = peopleOf(handle.state);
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
              people={people}
            />
          ))}
        </ul>
      </section>
      <section
        aria-labelledby="shared-with-me-title"
        className="flex flex-col gap-2"
        data-testid="shared-with-me"
        hidden={withMe.length === 0}
      >
        <h2 id="shared-with-me-title" className="text-body font-semibold">
          {t('sharedWithMe')}
        </h2>
        <ul className="flex flex-col divide-y divide-line rounded-image border border-line">
          {withMe.map((item) => (
            <SharedLine key={item.id} item={item} order={order} locale={locale} people={people} />
          ))}
        </ul>
      </section>
    </>
  );
}

/** Everyone the state knows by ID, with what their dot shows. */
function peopleOf(state: SessionState | null): Map<string, SharePerson & { active: boolean }> {
  const people = new Map<string, SharePerson & { active: boolean }>();
  for (const person of state?.participants ?? []) {
    people.set(person.id, {
      id: person.id,
      displayName: person.displayName,
      color: person.color,
      initial: person.emoji ?? participantInitial(person.displayName),
      active: person.status === 'active',
    });
  }
  return people;
}

type People = ReturnType<typeof peopleOf>;

/**
 * Who shares a line, as dots, and this person's part ("Shared · your part ⅓"). The dots are
 * decoration; the words name everyone with their part for a screen reader.
 */
function SharedBadge({
  item,
  people,
  meId,
  locale,
}: {
  item: SessionItemView;
  people: People;
  meId: string;
  locale: Locale;
}) {
  const t = useTranslations('table.drafts');
  const part = partText(item, meId);
  const total = item.shares.reduce((sum, share) => sum + share.weight, 0);
  const named = item.shares
    .map((share) => {
      const person = people.get(share.participantId);
      const fraction = partText(item, share.participantId) ?? '';
      return person ? `${person.displayName} ${fraction}` : null;
    })
    .filter((entry): entry is string => entry !== null);
  if (item.shares.length === 0 || total === 0) return null;
  return (
    <p className="flex items-center gap-2" data-testid="draft-shared" data-part={part ?? ''}>
      <span className="sr-only">
        {t('sharedWith', { people: new Intl.ListFormat(locale, { type: 'unit' }).format(named) })}
      </span>
      <span className="flex -space-x-2 rtl:space-x-reverse" aria-hidden>
        {item.shares.map((share) => {
          const person = people.get(share.participantId);
          return person ? (
            <PersonDot key={share.participantId} color={person.color} initial={person.initial} />
          ) : null;
        })}
      </span>
      <span className="text-caption font-semibold text-ink" aria-hidden>
        {t('sharedBadge', { part: part ?? '' })}
      </span>
    </p>
  );
}

/** Someone else's draft that this person shares: the dish, who added it and their part. */
function SharedLine({
  item,
  order,
  locale,
  people,
}: {
  item: SessionItemView;
  order: TableOrderInfo;
  locale: Locale;
  people: People;
}) {
  const t = useTranslations('table.drafts');
  const { handle } = useTableOrder();
  const meId = handle?.state?.me.participantId ?? '';
  const name = pickText(item.name, locale, order.defaultLocale);
  const owner = people.get(item.participantId)?.displayName ?? '';
  const price = formatPrice(item.lineTotalMinor, order.currency, order.lbpRate, locale);
  return (
    <li className="flex flex-col gap-1 p-3" data-testid="shared-line" data-item-id={item.id}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-body font-semibold">
          <span className="tabular-nums">{t('quantity', { count: String(item.quantity) })}</span>{' '}
          <bdi data-testid="shared-name">{name}</bdi>
        </p>
        <Price primary={price.primary} secondary={price.secondary} />
      </div>
      <p className="text-small text-muted" data-testid="shared-owner">
        {t('addedBy', { name: owner, part: partText(item, meId) ?? '' })}
      </p>
      <SharedBadge item={item} people={people} meId={meId} locale={locale} />
    </li>
  );
}

function DraftLine({
  item,
  handle,
  order,
  locale,
  unavailable,
  people,
}: {
  item: SessionItemView;
  handle: TableOrderHandle;
  order: TableOrderInfo;
  locale: Locale;
  unavailable: boolean;
  people: People;
}) {
  const t = useTranslations('table.drafts');
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const meId = handle.state?.me.participantId ?? item.participantId;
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
      <SharedBadge item={item} people={people} meId={meId} locale={locale} />
      <div className="flex flex-wrap gap-2">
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
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          data-testid="draft-share"
          aria-label={t('shareLabel', { name })}
          onClick={() => {
            setSharing(true);
          }}
        >
          {t('share')}
        </Button>
      </div>
      {sharing ? (
        <ShareSheet
          open
          onOpenChange={setSharing}
          item={item}
          dishName={name}
          people={[...people.values()].filter((person) => person.active)}
          meId={meId}
          onSave={async (shares) => {
            const answer = await handle.share(item.id, shares);
            if (answer.ok) tableOrder.announce(shares.length > 0 ? 'shared' : 'unshared', name);
            return answer;
          }}
        />
      ) : null}
      {failure ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {t(failure)}
        </p>
      ) : null}
    </li>
  );
}
