'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useId, useState } from 'react';

import { participantInitial, type PaymentNote, type SessionState } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { formatLbpRate } from '@radd/shared/money';
import {
  Button,
  Price,
  SegmentedControl,
  SegmentedControlItem,
  StatusChip,
  SYSTEM_COLORS,
} from '@radd/ui';

import { Confirming } from '@/components/confirming';
import { PayForSheet } from '@/components/pay-for-sheet';
import { ReceiptLink } from '@/components/receipt-link';
import { PersonDot } from '@/components/share-sheet';
import { type TableOrderInfo } from '@/components/table-join';
import { BILL_STATUS_TONES } from '@/lib/bill-status';
import { type Optimistic } from '@/lib/draft-items';
import { pickText } from '@/lib/preview';
import { isHost } from '@/lib/send-round';
import {
  type BillAnswer,
  type BillCard,
  billCards,
  type BillFailure,
  type BillMoney,
  billMoney,
  notOnBillYet,
  payablePeople,
  percentText,
} from '@/lib/table-bill';
import { billAsked, ordersAlone } from '@/lib/table-sheet';
import { type TableBillHandle } from '@/lib/use-table-bill';

/** The grey of someone the table's state no longer lists. */
const GONE_COLOR = SYSTEM_COLORS.allergenUnknown;

export interface BillTabProps {
  apiUrl: string;
  state: SessionState;
  order: TableOrderInfo;
  locale: Locale;
  bill: TableBillHandle;
  optimistic: Optimistic;
}

/** Why something about the bill did not go through, in the reader's words. */
function useFailureWords(): (failure: BillFailure) => string {
  const t = useTranslations('table.bill.problem');
  return ({ problem, retryAfter }) =>
    problem === 'RATE_LIMITED' ? t(problem, { seconds: retryAfter }) : t(problem);
}

/**
 * The Table sheet's **Bill** tab (P5-T02.b, UX §6.6, GROUP_ORDERING §8 and §11): how the bill is
 * split (the host switches it), a card for each person with something on it, mine first, the
 * table's total, who will pay for whom, and **Ask for the bill**. Every amount is the server's.
 *
 * Where each phone orders on its own (ADR-067) the server sends only this person's card: there is
 * no split, no table total and nobody to pay for.
 */
export function BillTab({ apiUrl, state, order, locale, bill: handle, optimistic }: BillTabProps) {
  const t = useTranslations('table.bill');
  const words = useFailureWords();
  const { bill, failure, calls, store } = handle;
  const alone = ordersAlone(state);

  /** Shows a change's answer: the bill after it, or why not (and the bill read again). */
  const settle = (answer: BillAnswer): string | null => {
    if (answer.ok) {
      store.put(answer.bill);
      return null;
    }
    store.refresh();
    return words(answer);
  };

  const retry = (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      data-testid="bill-retry"
      onClick={() => {
        store.refresh();
      }}
    >
      {t('retry')}
    </Button>
  );

  if (!bill) {
    return failure ? (
      <div className="flex flex-col items-start gap-2">
        <p
          role="alert"
          className="text-small font-semibold text-danger-text"
          data-testid="bill-problem"
        >
          {words(failure)}
        </p>
        {retry}
      </div>
    ) : (
      <p role="status" className="text-small text-muted" data-testid="bill-loading">
        {t('loading')}
      </p>
    );
  }

  const money = billMoney(bill, locale);
  const cards = billCards(bill, state);
  const missing = notOnBillYet(state);
  const nameOf = (participantId: string) => {
    const person = state.participants.find((entry) => entry.id === participantId);
    if (!person) return t('someone');
    return participantId === state.me.participantId
      ? t('you', { name: person.displayName })
      : person.displayName;
  };
  const listOf = (names: string[]) => new Intl.ListFormat(locale).format(names);

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="bill"
      data-version={bill.session.version}
      data-split={bill.split.inForce}
    >
      {billAsked(state) ? (
        <div
          className="flex flex-col gap-1 rounded-image border border-line p-3"
          data-testid="bill-asked"
        >
          <p className="text-body font-semibold">{t('asked.title')}</p>
          <p className="text-small text-muted">{t('asked.body')}</p>
          {bill.money.rateLocked && bill.money.showSecondary ? (
            <p className="text-caption text-muted" data-testid="bill-rate">
              {t('asked.rate', { rate: formatLbpRate(bill.money.lbpRate) })}
            </p>
          ) : null}
        </div>
      ) : null}
      {failure ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-small font-semibold text-danger-text">
            {t('stale')}
          </p>
          {retry}
        </div>
      ) : null}
      {missing.waiting > 0 ? (
        <p className="text-small text-muted" data-testid="bill-waiting">
          {t('waiting', { count: missing.waiting })}
        </p>
      ) : null}
      {alone ? null : <Split state={state} bill={handle} onChange={(answer) => settle(answer)} />}
      {cards.map((card) => (
        <Card
          key={card.card.participantId}
          card={card}
          bill={bill}
          money={money}
          order={order}
          locale={locale}
          name={nameOf(card.card.participantId)}
          coveredBy={listOf(card.card.coveredByIds.map(nameOf))}
          addedSincePaid={card.isMe && handle.addedSincePaid}
          receipt={
            // Mine, once nothing of it is left to pay (ADR-073); a payment taken back hides it.
            card.isMe && card.status !== null && card.card.dueMinor === 0 ? (
              <ReceiptLink
                apiUrl={apiUrl}
                sessionId={state.session.id}
                restaurantId={order.restaurantId}
              />
            ) : null
          }
        />
      ))}
      {bill.totals ? (
        <div
          className="flex items-start justify-between gap-3 border-t border-line pt-3"
          data-testid="bill-table-total"
        >
          <span className="flex flex-col">
            <span className="text-body font-semibold">{t('tableTotal')}</span>
            {bill.totals.paidMinor > 0 ? (
              <span className="text-caption text-muted">
                {t('paidAndLeft', {
                  paid: money.base(bill.totals.paidMinor),
                  left: money.base(bill.totals.dueMinor),
                })}
              </span>
            ) : null}
          </span>
          <Price {...money.both(bill.totals)} />
        </div>
      ) : null}
      {alone ? null : (
        <PayFor
          state={state}
          bill={handle}
          notes={bill.notes}
          payable={payablePeople(cards)}
          money={money}
          nameOf={nameOf}
          listOf={listOf}
          settle={settle}
        />
      )}
      {billAsked(state) ? null : (
        <Ask
          // At a table of phones on their own, only the server knows whether anyone sent a dish.
          ready={alone || missing.waiting > 0 || bill.lines.length > 0}
          alone={alone}
          drafts={missing.drafts}
          onAsk={async () => {
            const answer = await calls.ask();
            if (answer.ok) {
              const { status, version } = answer.bill.session;
              optimistic((shown) => ({
                ...shown,
                session: { ...shown.session, status },
              })).confirm(version);
            }
            return settle(answer);
          }}
        />
      )}
    </div>
  );
}

/** How the bill is split: the host's switch, or the words for everyone else. */
function Split({
  state,
  bill: { bill, calls },
  onChange,
}: {
  state: SessionState;
  bill: TableBillHandle;
  onChange: (answer: BillAnswer) => string | null;
}) {
  const t = useTranslations('table.bill.split');
  const labelId = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!bill) return null;
  const { chosen, inForce, includeEveryone, changeable } = bill.split;
  const host = isHost(state);
  const change = async (mode: 'by_person' | 'equal', everyone: boolean) => {
    setBusy(true);
    setProblem(null);
    const answer = await calls.split(mode, everyone);
    setBusy(false);
    setProblem(onChange(answer));
  };
  // Amounts staff set stop counting once the bill changes, until they set them again (ADR-069).
  const note =
    chosen === 'custom' ? (inForce === 'custom' ? t('customNote') : t('customLapsed')) : null;
  return (
    <div className="flex flex-col gap-2" data-testid="bill-split" data-chosen={chosen}>
      <p id={labelId} className="text-body font-semibold">
        {t('title')}
      </p>
      {host ? (
        <SegmentedControl
          aria-labelledby={labelId}
          value={chosen === 'custom' ? '' : chosen}
          disabled={busy || !changeable}
          onValueChange={(value) => {
            if (value === 'by_person' || value === 'equal') void change(value, includeEveryone);
          }}
        >
          <SegmentedControlItem value="by_person" data-testid="split-by-person">
            {t('by_person')}
          </SegmentedControlItem>
          <SegmentedControlItem value="equal" data-testid="split-equal">
            {t('equal')}
          </SegmentedControlItem>
        </SegmentedControl>
      ) : (
        <p className="text-small" data-testid="split-now">
          {t(inForce)}
        </p>
      )}
      {host && chosen === 'equal' ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-primary"
            checked={includeEveryone}
            disabled={busy || !changeable}
            data-testid="split-everyone"
            onChange={(event) => void change('equal', event.target.checked)}
          />
          <span className="text-body">{t('everyone')}</span>
        </label>
      ) : null}
      {note ? <p className="text-small text-muted">{note}</p> : null}
      <p className="text-caption text-muted">
        {changeable ? (host ? t('hostHint') : t('guestHint')) : t('locked')}
      </p>
      {problem ? (
        <p
          role="alert"
          className="text-small font-semibold text-danger-text"
          data-testid="split-problem"
        >
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** One line of a card's sums: the words, then the amount. */
function Sum({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt>{label}</dt>
      <dd>
        <bdi className="tabular-nums">{children}</bdi>
      </dd>
    </div>
  );
}

/**
 * One person's card (UX §6.6): their dishes and parts of dishes, what comes on top of them, and
 * what they are asked for in both currencies. When the table does not split by person, the sums
 * end with what they had, and the big total is their part.
 */
function Card({
  card: { card, person, isMe, lines, status },
  bill: { money: settings, split },
  money,
  order,
  locale,
  name,
  coveredBy,
  addedSincePaid,
  receipt,
}: {
  card: BillCard;
  bill: NonNullable<TableBillHandle['bill']>;
  money: BillMoney;
  order: TableOrderInfo;
  locale: Locale;
  name: string;
  /** Who paid for them, when the reader may know it. */
  coveredBy: string;
  addedSincePaid: boolean;
  /** **View receipt**, on this person's own card once it is paid. */
  receipt: ReactNode;
}) {
  const t = useTranslations('table.bill');
  const headingId = useId();
  const byPerson = split.inForce === 'by_person';
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-image border border-line p-3"
      data-testid="bill-card"
      data-person-id={card.participantId}
      data-me={isMe ? 'true' : 'false'}
      data-status={status ?? ''}
    >
      <div className="flex flex-wrap items-center gap-2">
        <PersonDot
          color={person?.color ?? GONE_COLOR}
          initial={person ? (person.emoji ?? participantInitial(person.displayName)) : '?'}
        />
        <h3 id={headingId} className="min-w-0 flex-1 text-body font-semibold">
          <bdi data-testid="bill-card-name">{name}</bdi>
        </h3>
        {status ? (
          <StatusChip tone={BILL_STATUS_TONES[status]} data-testid="bill-card-status">
            {status === 'covered_by' && coveredBy !== ''
              ? t('status.coveredBy', { names: coveredBy })
              : t(`status.${status}`)}
          </StatusChip>
        ) : null}
      </div>
      {addedSincePaid ? (
        <p className="text-small font-semibold text-ink" data-testid="bill-added-since">
          {t('addedSincePaid')}
        </p>
      ) : null}
      {lines.length === 0 ? (
        <p className="text-small text-muted">{t('nothingYet')}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1 text-small">
            {lines.map(({ itemId, item, part, amountMinor }) => (
              <li
                key={itemId}
                className="flex items-baseline justify-between gap-3"
                data-testid="bill-line"
                data-item-id={itemId}
                data-part={part ?? ''}
              >
                <span className="min-w-0">
                  {part ? (
                    <>
                      <bdi dir="ltr" className="font-semibold">
                        {part}
                      </bdi>{' '}
                    </>
                  ) : null}
                  {item ? (
                    <>
                      <span className="tabular-nums">
                        {t('quantity', { count: String(item.quantity) })}
                      </span>{' '}
                      <bdi>{pickText(item.name, locale, order.defaultLocale)}</bdi>
                    </>
                  ) : (
                    t('dish')
                  )}
                </span>
                <bdi className="shrink-0 tabular-nums" data-testid="bill-line-amount">
                  {money.base(amountMinor)}
                </bdi>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-1 border-t border-line pt-2 text-small text-muted">
            {card.discountMinor > 0 ? (
              <Sum label={t('discount')}>{money.base(-card.discountMinor)}</Sum>
            ) : null}
            <Sum label={t('subtotal')}>{money.base(card.subtotalMinor)}</Sum>
            {card.serviceMinor > 0 ? (
              <Sum label={t('service', { percent: percentText(settings.serviceBps) })}>
                {money.base(card.serviceMinor)}
              </Sum>
            ) : null}
            {card.taxMinor > 0 && !settings.taxInclusive ? (
              <Sum label={t('taxAdded', { percent: percentText(settings.taxBps) })}>
                {money.base(card.taxMinor)}
              </Sum>
            ) : null}
            {byPerson ? null : <Sum label={t('had')}>{money.base(card.ownTotalMinor)}</Sum>}
            {card.taxMinor > 0 && settings.taxInclusive ? (
              <Sum label={t('taxIncluded')}>{money.base(card.taxMinor)}</Sum>
            ) : null}
          </dl>
        </>
      )}
      {lines.length > 0 || status ? (
        <div className="flex items-start justify-between gap-3">
          <span className="flex flex-col">
            <span className="text-body font-semibold">{t(byPerson ? 'total' : 'part')}</span>
            {card.paidMinor > 0 && card.dueMinor > 0 ? (
              <span className="text-caption text-muted" data-testid="bill-card-left">
                {t('paidAndLeft', {
                  paid: money.base(card.paidMinor),
                  left: money.base(card.dueMinor),
                })}
              </span>
            ) : null}
          </span>
          <Price {...money.both(card)} className="text-title" data-testid="bill-card-total" />
        </div>
      ) : null}
      {receipt}
    </section>
  );
}

/** Who will pay for whom, and this person's own "I'll pay for…" (ADR-071). */
function PayFor({
  state,
  bill: { calls },
  notes,
  payable,
  money,
  nameOf,
  listOf,
  settle,
}: {
  state: SessionState;
  bill: TableBillHandle;
  notes: readonly PaymentNote[];
  payable: BillCard[];
  money: BillMoney;
  nameOf: (participantId: string) => string;
  listOf: (names: string[]) => string;
  settle: (answer: BillAnswer) => string | null;
}) {
  const t = useTranslations('table.bill.payFor');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const meId = state.me.participantId;
  const mine = notes.find((note) => note.payerParticipantId === meId) ?? null;
  if (notes.length === 0 && payable.length === 0) return null;
  const takeBack = async () => {
    setBusy(true);
    setProblem(settle(await calls.takeNoteBack()));
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-2">
      {notes.length > 0 ? (
        <ul className="flex flex-col gap-1 text-small" data-testid="bill-notes">
          {notes.map((note) => {
            const people = listOf(note.forParticipantIds.map(nameOf));
            const said =
              note.payerParticipantId === meId
                ? t('mine', { people })
                : t('theirs', { name: nameOf(note.payerParticipantId), people });
            return (
              <li key={note.id} data-testid="bill-note" data-payer-id={note.payerParticipantId}>
                {note.methodHint ? `${said} · ${t(`method.${note.methodHint}`)}` : said}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {payable.length > 0 ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            data-testid="pay-for"
            onClick={() => {
              setProblem(null);
              setOpen(true);
            }}
          >
            {mine ? t('change') : t('button')}
          </Button>
        ) : null}
        {mine ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            data-testid="pay-for-take-back"
            onClick={() => void takeBack()}
          >
            {t('takeBack')}
          </Button>
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="text-small font-semibold text-danger-text">
          {problem}
        </p>
      ) : null}
      {open ? (
        <PayForSheet
          onOpenChange={setOpen}
          people={payable.map((card) => ({
            card,
            name: nameOf(card.card.participantId),
            color: card.person?.color ?? GONE_COLOR,
            initial: card.person
              ? (card.person.emoji ?? participantInitial(card.person.displayName))
              : '?',
          }))}
          meId={meId}
          note={mine}
          money={money}
          onSave={async (participantIds, method) =>
            settle(await calls.payFor(participantIds, method))
          }
        />
      ) : null}
    </div>
  );
}

/** **Ask for the bill**, with what it does said before it is done (ADR-070). */
function Ask({
  ready,
  alone,
  drafts,
  onAsk,
}: {
  ready: boolean;
  alone: boolean;
  /** Dishes at the table not sent yet: they will not be on the bill. */
  drafts: number;
  onAsk: () => Promise<string | null>;
}) {
  const t = useTranslations('table.bill.ask');
  const hintId = useId();
  return (
    <div className="flex flex-col gap-1">
      <Confirming
        tone="primary"
        button={t('button')}
        title={t('title')}
        body={
          <>
            <p>{t(alone ? 'bodyAlone' : 'body')}</p>
            {drafts > 0 ? <p data-testid="bill-drafts">{t('drafts', { count: drafts })}</p> : null}
          </>
        }
        confirm={t('confirm')}
        cancel={t('cancel')}
        testId="bill-ask"
        disabled={!ready}
        describedBy={ready ? undefined : hintId}
        onConfirm={onAsk}
      />
      {ready ? null : (
        <p id={hintId} className="text-caption text-muted">
          {t('nothingYet')}
        </p>
      )}
    </div>
  );
}
