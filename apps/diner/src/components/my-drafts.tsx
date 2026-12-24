'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';

import { participantInitial, type SessionItemView, type SessionState } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { formatPrice } from '@radd/shared/money';
import { Button, Price, StatusChip, type StatusTone } from '@radd/ui';

import { PersonDot, ShareSheet, type SharePerson } from '@/components/share-sheet';
import { type TableOrderInfo } from '@/components/table-join';
import { draftDetails, draftUnavailable, type Unavailable } from '@/lib/dish-order';
import { pickText } from '@/lib/preview';
import { partText } from '@/lib/share-draft';
import { tableOrder, type TableOrderHandle, useTableOrder } from '@/lib/table-order';
import {
  billAsked,
  chipOf,
  type LineChip,
  linesOf,
  ordersAlone,
  refusalReason,
  sharedWith,
  staffTakesOrders,
} from '@/lib/table-sheet';

/**
 * The Table sheet's **Mine** tab (P4-T07, GROUP_ORDERING §5 and §11; first built as "My order"
 * under the menu in P4-T05.b): the lines this phone added and has not sent yet, each with what
 * was chosen, its price, **Change** (the dish sheet again, starting from the line), **Remove** and
 * **Share** (P4-T06, the "Share with…" sheet); then the lines it sent, each with its live status;
 * then the lines others added and share with this person ("Shared with you", to read only: a
 * sharer cannot leave a share). A draft whose dish or option the kitchen switched off since shows
 * "No longer available" (GO §5.4), worked out from the page's live availability.
 */
export function MineLists({
  handle,
  order,
  onNavigate,
  afterDrafts,
}: {
  handle: TableOrderHandle;
  order: TableOrderInfo;
  /** Called before a line's **Change** opens the dish sheet, so the Table sheet closes. */
  onNavigate: () => void;
  /** Shown under the drafts: "Send my order" (P4-T08.b). */
  afterDrafts?: ReactNode;
}) {
  const t = useTranslations('table.drafts');
  const tOrder = useTranslations('table.order');
  const locale = useLocale() as Locale;
  const state = handle.state;
  const meId = state?.me.participantId ?? '';
  const own = state ? linesOf(state, meId) : [];
  const drafts = own.filter((item) => item.status === 'draft');
  const sent = own.filter((item) => item.status !== 'draft');
  const withMe = state ? sharedWith(state, meId) : [];
  const people = peopleOf(state);
  // At a staff-entry table the waiter adds every line (P4-T13): the phone only follows them.
  const staffOrders = staffTakesOrders(state);
  const unavailable: Unavailable = {
    itemIds: new Set(order.unavailableItemIds),
    optionIds: new Set(order.unavailableOptionIds),
  };

  return (
    <>
      {own.length === 0 && withMe.length === 0 ? (
        <p className="text-small text-muted" data-testid="mine-empty">
          {tOrder(staffOrders ? 'emptyStaff' : billAsked(state) ? 'nothing' : 'empty')}
        </p>
      ) : null}
      <section
        aria-labelledby="my-drafts-title"
        className="flex flex-col gap-2"
        data-testid="my-drafts"
        hidden={drafts.length === 0}
      >
        <h3 id="my-drafts-title" className="text-body font-semibold">
          {t('title')}
        </h3>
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
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      </section>
      {afterDrafts}
      <section
        aria-labelledby="my-sent-title"
        className="flex flex-col gap-2"
        data-testid="my-sent"
        hidden={sent.length === 0}
      >
        <h3 id="my-sent-title" className="text-body font-semibold">
          {tOrder(staffOrders ? 'staffAdded' : 'sent')}
        </h3>
        <ul className="flex flex-col divide-y divide-line rounded-image border border-line">
          {sent.map((item) => (
            <OrderLine
              key={item.id}
              item={item}
              order={order}
              locale={locale}
              people={people}
              meId={meId}
              reason={state ? refusalReason(state, item) : null}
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
        <h3 id="shared-with-me-title" className="text-body font-semibold">
          {t('sharedWithMe')}
        </h3>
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
export function peopleOf(
  state: SessionState | null,
): Map<string, SharePerson & { active: boolean }> {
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

export type People = ReturnType<typeof peopleOf>;

/**
 * Who shares a line, as dots, and this person's part ("Shared · your part ⅓"). The dots are
 * decoration; the words name everyone with their part for a screen reader.
 */
export function SharedBadge({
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

/** A line's live status in words (UX §6.5), with staff's reason when it was not accepted. */
export function LineStatus({ item, reason }: { item: SessionItemView; reason?: string | null }) {
  const t = useTranslations('table.status');
  const tOrder = useTranslations('table.order');
  const chip = chipOf(item.status);
  if (chip === null) return null;
  return (
    <span className="flex flex-col gap-0.5" data-testid="line-status" data-chip={chip}>
      <StatusChip tone={CHIP_TONES[chip]}>{t(chip)}</StatusChip>
      {reason ? (
        <span className="text-caption text-muted" data-testid="line-reason">
          {tOrder('reason', { reason })}
        </span>
      ) : null}
    </span>
  );
}

const CHIP_TONES: Record<LineChip, StatusTone> = {
  draft: 'draft',
  waiting: 'waiting',
  kitchen: 'kitchen',
  ready: 'ready',
  served: 'served',
  notAccepted: 'refused',
};

/**
 * Someone else's line that a person shares: the dish, who added it, that person's part and its
 * status. In **Mine** it is the phone's own person ("your part ⅓"); in the **Table** tab, the
 * person it is listed under.
 */
export function SharedLine({
  item,
  order,
  locale,
  people,
  forId,
  mine = true,
}: {
  item: SessionItemView;
  order: TableOrderInfo;
  locale: Locale;
  people: People;
  /** Whose part is shown. */
  forId?: string;
  /** Whether the line is shown to the person who shares it ("your part"). */
  mine?: boolean;
}) {
  const t = useTranslations('table.drafts');
  const tOrder = useTranslations('table.order');
  const { handle } = useTableOrder();
  const meId = handle?.state?.me.participantId ?? '';
  const whose = forId ?? meId;
  const name = pickText(item.name, locale, order.defaultLocale);
  const owner = people.get(item.participantId)?.displayName ?? '';
  const price = formatPrice(item.lineTotalMinor, order.currency, order.lbpRate, locale);
  const part = partText(item, whose) ?? '';
  return (
    <li className="flex flex-col gap-1 p-3" data-testid="shared-line" data-item-id={item.id}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-body font-semibold">
          <span className="tabular-nums">{t('quantity', { count: String(item.quantity) })}</span>{' '}
          <bdi data-testid="shared-name">{name}</bdi>
        </p>
        <Price primary={price.primary} secondary={price.secondary} />
      </div>
      <p className="text-small text-muted" data-testid="shared-owner" data-part={part}>
        {mine ? t('addedBy', { name: owner, part }) : tOrder('sharedFrom', { name: owner, part })}
      </p>
      <SharedBadge item={item} people={people} meId={whose} locale={locale} />
      <LineStatus item={item} />
    </li>
  );
}

/**
 * A line that is not this phone's to change here: a sent line of its own in **Mine**, or anyone's
 * line in the **Table** tab. What was chosen, its price, who shares it and its live status.
 */
export function OrderLine({
  item,
  order,
  locale,
  people,
  meId,
  reason,
}: {
  item: SessionItemView;
  order: TableOrderInfo;
  locale: Locale;
  people: People;
  meId: string;
  reason: string | null;
}) {
  const t = useTranslations('table.drafts');
  const name = pickText(item.name, locale, order.defaultLocale);
  const details = draftDetails(item, locale, order.defaultLocale, (ingredient) =>
    t('without', { name: ingredient }),
  );
  const price = formatPrice(item.lineTotalMinor, order.currency, order.lbpRate, locale);
  return (
    <li
      className="flex flex-col gap-1 p-3"
      data-testid="order-line"
      data-item-id={item.id}
      data-status={item.status}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-body font-semibold">
            <span className="tabular-nums">{t('quantity', { count: String(item.quantity) })}</span>{' '}
            <bdi data-testid="order-line-name">{name}</bdi>
          </p>
          {details.length > 0 ? (
            <p className="text-small text-muted">{details.join(' · ')}</p>
          ) : null}
        </div>
        <Price primary={price.primary} secondary={price.secondary} />
      </div>
      <SharedBadge item={item} people={people} meId={meId} locale={locale} />
      <LineStatus item={item} reason={reason} />
    </li>
  );
}

export function DraftLine({
  item,
  handle,
  order,
  locale,
  unavailable,
  people,
  onNavigate,
}: {
  item: SessionItemView;
  handle: TableOrderHandle;
  order: TableOrderInfo;
  locale: Locale;
  unavailable: boolean;
  people: People;
  onNavigate: () => void;
}) {
  const t = useTranslations('table.drafts');
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const meId = handle.state?.me.participantId ?? item.participantId;
  // Each phone on its own (P4-T08.c, ADR-067): nothing is shared, so no **Share**.
  const canShare = !ordersAlone(handle.state);
  // Once the bill was asked for, the server takes no change to a draft until staff open the table
  // again (ADR-070).
  const fixed = billAsked(handle.state);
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
      <LineStatus item={item} />
      <div className="flex flex-wrap gap-2" hidden={fixed}>
        <Button asChild size="sm" variant="secondary">
          <Link
            href={`/r/${encodeURIComponent(order.slug)}/d/${encodeURIComponent(item.menuItemId)}?item=${encodeURIComponent(item.id)}`}
            data-testid="draft-change"
            aria-label={t('changeLabel', { name })}
            onClick={onNavigate}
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
        {canShare ? (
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
        ) : null}
      </div>
      {sharing && canShare && !fixed ? (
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
