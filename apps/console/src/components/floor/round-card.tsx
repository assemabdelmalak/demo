'use client';

import { MoreVertical } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { type Currency, formatMoney } from '@radd/shared';
import {
  Alert,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  StatusChip,
  useToast,
} from '@radd/ui';

import { DecideDialog } from './decide-dialog';
import { QuantityDialog, RemoveLineDialog } from './line-dialogs';
import { useDecideRound } from './use-floor-api';
import { useFloorFailure } from './use-floor-failure';

import {
  acceptAllBody,
  isSoldOut,
  lineDetails,
  localized,
  minutesSince,
  ownerName,
  type PendingLine,
  type PendingRound,
  removedNames,
  roundTotal,
  senderName,
} from '@/lib/floor';

export interface RoundCardProps {
  round: PendingRound;
  restaurantId: string;
  currency: Currency;
  pinSession: boolean;
  now: number;
  onChanged: () => Promise<void>;
}

/**
 * One order waiting for staff (P4-T09.a, ADR-064): its table, who sent it and how long ago, its
 * lines with their choices and notes, and what staff can do: accept it all, or review it line by
 * line (accept some, decline some with a reason the diner reads). A dish switched off since it
 * was sent is marked, and the order then opens for review rather than a one-tap accept.
 */
export function RoundCard({
  round,
  restaurantId,
  currency,
  pinSession,
  now,
  onChanged,
}: RoundCardProps) {
  const t = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const decide = useDecideRound(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quantityLine, setQuantityLine] = useState<PendingLine | null>(null);
  const [removingLine, setRemovingLine] = useState<PendingLine | null>(null);
  const money = (minor: number) => formatMoney(minor, currency, locale === 'ar' ? 'ar' : 'en');
  const sender = senderName(round);
  const soldOut = round.items.filter(isSoldOut).length;
  const titleId = `round-${round.round.id}`;
  const label = round.tableLabel;

  const acceptAll = async () => {
    if (busy) return;
    setBusy(true);
    const result = await decide({ roundId: round.round.id, body: acceptAllBody(round) });
    setBusy(false);
    if (result.ok) {
      toast({ title: t('accepted', { label, number: round.round.number }), tone: 'success' });
      await onChanged();
      return;
    }
    failed(result.failure);
  };

  return (
    <article
      data-testid="floor-round"
      data-round={round.round.id}
      data-table={label}
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-sheet border border-border bg-card p-4"
    >
      <header className="flex flex-col gap-1">
        <h3 id={titleId} className="text-body font-semibold">
          {t('title', { label, number: round.round.number })}
        </h3>
        <p className="text-caption text-muted">
          {sender ? t('from', { name: sender }) : t('fromStaff')} ·{' '}
          {t('sentAgo', { minutes: minutesSince(round.round.submittedAt, now) })}
          {round.groupOrdering ? null : <> · {t('eachOnOwn')}</>}
        </p>
      </header>
      {soldOut > 0 ? <Alert tone="danger">{t('soldOutAlert', { count: soldOut })}</Alert> : null}
      <ul className="flex flex-col divide-y divide-border">
        {round.items.map((line) => {
          const owner = ownerName(round, line);
          const details = lineDetails(line, locale);
          const removed = removedNames(line, locale);
          return (
            <li
              key={line.id}
              data-testid="floor-line"
              data-item={line.id}
              className="flex items-start gap-2 py-2"
            >
              <span className="min-w-8 font-semibold tabular-nums">
                {t('quantity', { quantity: line.quantity })}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>{localized(line.name, locale)}</span>
                  {isSoldOut(line) ? <StatusChip tone="refused">{t('soldOut')}</StatusChip> : null}
                </p>
                {details.length > 0 ? (
                  <p className="text-caption text-muted">{details.join(' · ')}</p>
                ) : null}
                {removed.length > 0 ? (
                  <p className="text-caption">{t('without', { names: removed.join(', ') })}</p>
                ) : null}
                {line.note ? (
                  <p className="text-caption">
                    {t('note')} <q>{line.note}</q>
                  </p>
                ) : null}
                {round.groupOrdering && owner && owner !== sender ? (
                  <p className="text-caption text-muted">{t('forPerson', { name: owner })}</p>
                ) : null}
              </div>
              <span className="text-small tabular-nums">{money(line.lineTotalMinor)}</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('lineMenu', { name: localized(line.name, locale) })}
                  >
                    <MoreVertical aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      setQuantityLine(line);
                    }}
                  >
                    {t('changeQuantity')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setRemovingLine(line);
                    }}
                  >
                    {t('takeOff')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>
      <p className="flex justify-between text-small">
        <span>{t('total')}</span>
        <span className="font-semibold tabular-nums">{money(roundTotal(round))}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {soldOut === 0 ? (
          <Button type="button" aria-disabled={busy} onClick={() => void acceptAll()}>
            {busy ? t('working') : t('acceptAll')}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={soldOut === 0 ? 'secondary' : 'primary'}
          onClick={() => {
            setReviewing(true);
          }}
        >
          {t('review')}
        </Button>
      </div>
      <DecideDialog
        open={reviewing}
        round={round}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setReviewing(false);
        }}
        onChanged={onChanged}
      />
      <QuantityDialog
        line={quantityLine}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setQuantityLine(null);
        }}
        onChanged={onChanged}
      />
      <RemoveLineDialog
        line={removingLine}
        round={round}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setRemovingLine(null);
        }}
        onChanged={onChanged}
      />
    </article>
  );
}
