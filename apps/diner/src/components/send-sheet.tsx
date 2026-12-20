'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';

import { type RoundSendMode, type SessionItemView, type SessionState } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { formatPrice } from '@radd/shared/money';
import { Button, Price, Sheet, SheetContent, SheetDescription, SheetTitle } from '@radd/ui';

import { type TableOrderInfo } from '@/components/table-join';
import { menuEvents } from '@/lib/analytics.client';
import { draftDetails, type Unavailable } from '@/lib/dish-order';
import { type Optimistic } from '@/lib/draft-items';
import { orderRequestId } from '@/lib/order-request-id';
import { pickText } from '@/lib/preview';
import {
  keepsKey,
  type LineProblem,
  linesSignature,
  phonesSend,
  type SendAnswer,
  sendPlan,
  sendRound,
} from '@/lib/send-round';

export interface SendControlsProps {
  mode: RoundSendMode;
  state: SessionState;
  order: TableOrderInfo;
  apiUrl: string;
  sessionId: string;
  optimistic: Optimistic;
}

function unavailableOf(order: TableOrderInfo): Unavailable {
  return {
    itemIds: new Set(order.unavailableItemIds),
    optionIds: new Set(order.unavailableOptionIds),
  };
}

/**
 * "Send my order" (at the bottom of **Mine**) or the host's "Send everyone's ready orders" (in the
 * **Table** tab, under "1 of 2 ready"), and the send confirmation it opens (P4-T08.b, UX §6.5).
 * Shown only where people at the table send their own orders. "Send my order" stays off while a
 * draft of the person's cannot be sent now (E5), with the reason under it; the server checks
 * everything again when the person sends.
 */
export function SendControls(props: SendControlsProps) {
  const { mode, state, order } = props;
  const t = useTranslations('table.send');
  const hintId = useId();
  const [open, setOpen] = useState(false);
  if (!phonesSend(state)) return null;
  const plan = sendPlan(state, mode, unavailableOf(order));
  if (mode === 'mine' && plan.lines.length === 0) return null;
  const blocked = mode === 'mine' && plan.unavailable.length > 0;
  const nothing = plan.lines.length === 0;
  const hint = blocked ? t('blockedHint') : nothing ? t('nobodyReady') : null;
  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        variant={mode === 'mine' ? 'primary' : 'secondary'}
        disabled={blocked || nothing}
        aria-describedby={hint ? hintId : undefined}
        data-testid={mode === 'mine' ? 'send-mine' : 'send-all-ready'}
        data-lines={plan.lines.length}
        onClick={() => {
          setOpen(true);
        }}
      >
        {mode === 'mine' ? t('mine') : t('allReady')}
      </Button>
      {hint ? (
        <p id={hintId} className="text-caption text-muted" data-testid="send-hint">
          {hint}
        </p>
      ) : null}
      {open ? <SendSheet {...props} onOpenChange={setOpen} /> : null}
    </div>
  );
}

const LINE_PROBLEMS: Record<LineProblem, 'lineUnavailable' | 'lineClosed' | 'lineChoices'> = {
  unavailable: 'lineUnavailable',
  closed: 'lineClosed',
  choices: 'lineChoices',
};

/**
 * The send confirmation (UX §6.5), a full sheet: every line that would go, with its choices and
 * note, its price, a re-priced line's "Price updated from $12.00 to $13.00" (E6), and a line that
 * cannot go with why; the total in both currencies; and the button that sends. Mount it only
 * while open, so each time it starts from the table as it is.
 *
 * The send's `Idempotency-Key` is kept for a retry after no answer (E11, the same round comes
 * back) and made anew after any answer the server gave on purpose, since the same key would
 * replay it.
 */
function SendSheet({
  mode,
  state,
  order,
  apiUrl,
  sessionId,
  optimistic,
  onOpenChange,
}: SendControlsProps & { onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('table.send');
  const tDrafts = useTranslations('table.drafts');
  const locale = useLocale() as Locale;
  const plan = sendPlan(state, mode, unavailableOf(order));
  const key = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<SendAnswer | null>(null);
  // What the server found on lines, kept until those lines change.
  const [found, setFound] = useState<{ signature: string; lines: Map<string, LineProblem> }>({
    signature: '',
    lines: new Map(),
  });
  const signature = linesSignature(plan.lines);
  const serverFound = found.signature === signature ? found.lines : new Map<string, LineProblem>();
  const people = new Map(state.participants.map((person) => [person.id, person.displayName]));
  const phoneFound = new Set(plan.unavailable.map((item) => item.id));
  const blocked = plan.lines.some((item) => phoneFound.has(item.id) || serverFound.has(item.id));
  const approval = state.session.orderingMode === 'diner_with_approval';
  const total = formatPrice(plan.totalMinor, order.currency, order.lbpRate, locale);
  const money = (minor: number) =>
    formatPrice(minor, order.currency, order.lbpRate, locale).primary;

  const send = async () => {
    setBusy(true);
    setAnswer(null);
    key.current ??= orderRequestId();
    const sent = await sendRound(
      { apiUrl, sessionId, optimistic },
      plan,
      plan.priceChanged.length > 0,
      key.current,
    );
    if (!keepsKey(sent)) key.current = null;
    setBusy(false);
    if (sent.ok) {
      menuEvents(apiUrl).track(order.restaurantId, { type: 'send_round' }, locale);
      onOpenChange(false);
      return;
    }
    if (sent.problem === 'LINES') {
      setFound({
        signature,
        lines: new Map(sent.lines.map((line) => [line.itemId, line.problem])),
      });
    }
    setAnswer(sent);
  };

  const groups = plan.owners
    .map((owner) => ({ owner, lines: plan.lines.filter((item) => item.participantId === owner) }))
    .filter((group) => group.lines.length > 0)
    .sort((a, b) =>
      a.owner === state.me.participantId ? -1 : b.owner === state.me.participantId ? 1 : 0,
    );

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto flex h-[90dvh] max-w-md flex-col gap-4 overflow-y-auto"
        data-testid="send-sheet"
        data-mode={mode}
      >
        <div className="flex flex-col gap-1">
          <SheetTitle>{mode === 'mine' ? t('mine') : t('allReady')}</SheetTitle>
          <SheetDescription className="text-small text-muted">
            {approval ? t('approval') : t('direct')}
          </SheetDescription>
        </div>
        {plan.lines.length === 0 ? (
          <p className="text-small text-muted" data-testid="send-empty">
            {t('empty')}
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.owner} className="flex flex-col gap-2" data-testid="send-group">
              {mode === 'all_ready' ? (
                <h3 className="text-body font-semibold">
                  <bdi>
                    {group.owner === state.me.participantId
                      ? t('you', { name: people.get(group.owner) ?? '' })
                      : (people.get(group.owner) ?? '')}
                  </bdi>
                </h3>
              ) : null}
              <ul className="flex flex-col divide-y divide-line rounded-image border border-line">
                {group.lines.map((item) => (
                  <SendLine
                    key={item.id}
                    item={item}
                    order={order}
                    locale={locale}
                    problem={
                      serverFound.get(item.id) ?? (phoneFound.has(item.id) ? 'unavailable' : null)
                    }
                    money={money}
                    without={(name) => tDrafts('without', { name })}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
        {plan.lines.length > 0 ? (
          <div className="flex items-start justify-between gap-3" data-testid="send-total">
            <span className="flex flex-col">
              <span className="text-body font-semibold">{t('total')}</span>
              <span className="text-caption text-muted">{t('beforeService')}</span>
            </span>
            <Price primary={total.primary} secondary={total.secondary} />
          </div>
        ) : null}
        {blocked ? (
          <p
            role="alert"
            className="text-small font-semibold text-danger-text"
            data-testid="send-blocked"
          >
            {mode === 'mine' ? t('blockedMine') : t('blockedAll')}
          </p>
        ) : plan.priceChanged.length > 0 ? (
          <p
            role="status"
            className="text-small font-semibold text-ink"
            data-testid="send-price-note"
          >
            {t('priceNote')}
          </p>
        ) : null}
        {answer && !answer.ok && answer.problem !== 'LINES' ? (
          <p
            role="alert"
            className="text-small font-semibold text-danger-text"
            data-testid="send-problem"
            data-problem={answer.problem}
          >
            {answer.problem === 'PRICE_CHANGED'
              ? t('problem.PRICE_CHANGED')
              : answer.problem === 'RATE_LIMITED'
                ? t('problem.RATE_LIMITED', { seconds: String(answer.retryAfter) })
                : t(`problem.${answer.problem}`)}
          </p>
        ) : null}
        <div className="mt-auto flex flex-col gap-2">
          <Button
            type="button"
            disabled={busy || blocked || plan.lines.length === 0}
            data-testid="send-confirm"
            onClick={() => void send()}
          >
            {busy ? t('sending') : approval ? t('toStaff') : t('toKitchen')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t('back')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function SendLine({
  item,
  order,
  locale,
  problem,
  money,
  without,
}: {
  item: SessionItemView;
  order: TableOrderInfo;
  locale: Locale;
  problem: LineProblem | null;
  money: (minor: number) => string;
  without: (name: string) => string;
}) {
  const t = useTranslations('table.send');
  const tDrafts = useTranslations('table.drafts');
  const name = pickText(item.name, locale, order.defaultLocale);
  const details = draftDetails(item, locale, order.defaultLocale, without);
  const price = formatPrice(item.lineTotalMinor, order.currency, order.lbpRate, locale);
  return (
    <li
      className="flex flex-col gap-1 p-3"
      data-testid="send-line"
      data-item-id={item.id}
      data-problem={problem ?? ''}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-body font-semibold">
            <span className="tabular-nums">
              {tDrafts('quantity', { count: String(item.quantity) })}
            </span>{' '}
            <bdi data-testid="send-line-name">{name}</bdi>
          </p>
          {details.length > 0 ? (
            <p className="text-small text-muted">{details.join(' · ')}</p>
          ) : null}
        </div>
        <Price primary={price.primary} secondary={price.secondary} />
      </div>
      {item.priceChangedFromMinor !== null ? (
        <p className="text-caption font-semibold text-ink" data-testid="send-line-price">
          {t('priceUpdated', {
            from: money(item.priceChangedFromMinor),
            to: money(item.lineTotalMinor),
          })}
        </p>
      ) : null}
      {problem ? (
        <p className="text-caption font-semibold text-danger-text" data-testid="send-line-problem">
          {t(LINE_PROBLEMS[problem])}
        </p>
      ) : null}
    </li>
  );
}
