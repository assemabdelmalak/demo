'use client';

import { Undo2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { cn } from '@radd/ui';

import { lineDetails, localized, minutesSince, removedNames } from '@/lib/floor';
import {
  canBump,
  type KitchenLine,
  type KitchenStatus,
  type KitchenTicket,
  nextStatus,
  previousStatus,
  ticketReady,
  timerTone,
} from '@/lib/kitchen';

/*
 * Colours for the dark kitchen display, chosen for AA contrast on its dark cards (the console's
 * light-mode success and warning tones are too dark there).
 */
const TONE_BORDER = {
  normal: 'border-border',
  amber: 'border-[#e8a33d]',
  red: 'border-[#f97066]',
} as const;
const TONE_TIMER = {
  normal: 'bg-secondary text-foreground',
  amber: 'bg-[#e8a33d] text-black',
  red: 'bg-[#f97066] text-black',
} as const;
const STATUS_CHIP: Record<KitchenStatus, string> = {
  accepted: 'border border-foreground/40 text-foreground',
  preparing: 'bg-[#7dd3c0] text-black',
  ready: 'bg-[#4cc38a] text-black',
};

export interface TicketCardProps {
  ticket: KitchenTicket;
  now: number;
  /** A dish is being moved or the order bumped: the card's buttons wait. */
  busy: boolean;
  onMove: (line: KitchenLine, to: KitchenStatus) => void;
  onBump: (ticket: KitchenTicket) => void;
}

/**
 * One order on the kitchen display (P4-T10, ADR-064; UX §7): the table large, its timer (amber
 * from 8 minutes, red from 15), staff's note, and each dish as a big button that moves it on
 * (new → preparing → ready), with Undo beside a started dish and "Bump order" for the rest.
 * Read from two metres away on a 10" landscape tablet.
 */
export function TicketCard({ ticket, now, busy, onMove, onBump }: TicketCardProps) {
  const t = useTranslations('kitchen');
  const locale = useLocale();
  const tone = timerTone(ticket.acceptedAt, now);
  const minutes = minutesSince(ticket.acceptedAt, now);
  const ready = ticketReady(ticket);
  const titleId = `ticket-${ticket.roundId}`;
  const [pressed, setPressed] = useState<string | null>(null);

  const move = (line: KitchenLine, to: KitchenStatus | null) => {
    if (!to || busy) return;
    setPressed(line.id);
    onMove(line, to);
  };

  return (
    <article
      data-testid="kitchen-ticket"
      data-round={ticket.roundId}
      data-table={ticket.tableLabel}
      data-tone={tone}
      data-ready={ready ? 'true' : 'false'}
      aria-labelledby={titleId}
      className={cn(
        'flex flex-col gap-3 rounded-sheet border-4 bg-card p-4',
        ready ? 'border-[#4cc38a]' : TONE_BORDER[tone],
      )}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col">
          <h2 id={titleId} className="text-[2rem] leading-tight font-bold">
            {t('ticket.title', { label: ticket.tableLabel })}
          </h2>
          <p className="text-dish text-muted-foreground">
            {t('ticket.order', { number: ticket.roundNumber })}
          </p>
        </div>
        <p
          data-testid="kitchen-timer"
          className={cn(
            'rounded-chip px-3 py-1 text-title font-bold tabular-nums',
            TONE_TIMER[tone],
          )}
        >
          {t('ticket.minutes', { minutes })}
        </p>
      </header>
      {ticket.kitchenNote ? (
        <p className="rounded-input bg-secondary px-3 py-2 text-dish font-semibold">
          {t('ticket.staffNote', { note: ticket.kitchenNote })}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {ticket.lines.map((line) => {
          const name = localized(line.name, locale);
          const details = lineDetails(line, locale);
          const removed = removedNames(line, locale);
          const next = nextStatus(line.status);
          const back = previousStatus(line.status);
          const status = t(`status.${line.status}`);
          return (
            <li key={line.id} className="flex items-stretch gap-2">
              <button
                type="button"
                data-testid="kitchen-line"
                data-item={line.id}
                data-status={line.status}
                aria-disabled={next === null || busy}
                aria-busy={busy && pressed === line.id}
                onClick={() => {
                  move(line, next);
                }}
                className={cn(
                  'flex min-h-16 flex-1 flex-col gap-1 rounded-input border border-border px-3 py-2 text-start',
                  'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  next ? 'hover:bg-secondary' : 'cursor-default',
                  line.status === 'ready' && 'opacity-80',
                )}
              >
                <span className="flex w-full items-start justify-between gap-3">
                  <span
                    className={cn(
                      'text-[1.5rem] leading-snug font-semibold',
                      line.status === 'ready' && 'line-through decoration-2',
                    )}
                  >
                    <span className="tabular-nums">{line.quantity}×</span> <bdi>{name}</bdi>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded-chip px-3 py-1 text-small font-semibold',
                      STATUS_CHIP[line.status],
                    )}
                  >
                    {status}
                  </span>
                </span>
                {details.length > 0 ? (
                  <span className="text-dish">
                    <bdi>{details.join(' · ')}</bdi>
                  </span>
                ) : null}
                {removed.length > 0 ? (
                  <span className="text-dish font-semibold text-[#f97066]">
                    <bdi>{t('ticket.without', { names: removed.join(', ') })}</bdi>
                  </span>
                ) : null}
                {line.note ? (
                  <span className="text-dish italic">
                    <bdi>{t('ticket.note', { note: line.note })}</bdi>
                  </span>
                ) : null}
                <span className="text-small text-muted-foreground">
                  <bdi>{t('ticket.forPerson', { name: line.personName })}</bdi>
                </span>
                {/* The button's name is what it shows; screen readers also hear what a tap does. */}
                <span className="sr-only">
                  {next ? t('action.next', { next: t(`status.${next}`) }) : t('action.ready')}
                </span>
              </button>
              {back ? (
                <button
                  type="button"
                  data-testid="kitchen-undo"
                  aria-label={t('action.undo', { name })}
                  disabled={busy}
                  onClick={() => {
                    move(line, back);
                  }}
                  className="flex min-w-12 items-center justify-center rounded-input border border-border hover:bg-secondary focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                >
                  <Undo2 aria-hidden="true" className="size-6 rtl:-scale-x-100" />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canBump(ticket) ? (
        <button
          type="button"
          data-testid="kitchen-bump"
          disabled={busy}
          onClick={() => {
            onBump(ticket);
          }}
          className="min-h-14 rounded-input bg-primary px-4 text-title font-bold text-on-primary hover:bg-primary-hover focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
        >
          {busy ? t('ticket.working') : t('ticket.bump')}
        </button>
      ) : (
        <p className="text-center text-title font-bold text-[#4cc38a]">{t('ticket.allReady')}</p>
      )}
    </article>
  );
}
