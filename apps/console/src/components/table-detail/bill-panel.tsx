'use client';

import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';

import { formatLbpRate } from '@radd/shared';
import { Alert, Avatar, Button, Price, StatusChip, SYSTEM_COLORS } from '@radd/ui';

import { type BillChange, BillChangeDialog } from './bill-change-dialogs';
import { PrintBill } from './print-bill';
import { RecordPaymentDialog } from './record-payment-dialog';
import { type BillMoney, useBillMoney } from './use-bill-money';
import { useBillSave } from './use-bill-save';
import { useDiscountWords } from './use-discount-words';
import { useAskForBill, useReopenPerson, useReopenTable, useTableBill } from './use-table-api';

import { type BillDiscount, type BillPowers, newDiscount } from '@/lib/bill-changes';
import { localized } from '@/lib/floor';
import { bpsToPercent, formatTime } from '@/lib/numbers';
import {
  billStatusTone,
  choiceOf,
  draftForAll,
  draftForPerson,
  draftFromNote,
  owing,
  type PaymentDraft,
  type RecordedPayment,
  type StaffBill,
  type StaffBillCard,
  staffBillCards,
} from '@/lib/table-bill';
import { personName, type TableDetail } from '@/lib/table-detail';

export interface BillPanelProps {
  apiUrl: string;
  restaurantId: string;
  detail: TableDetail;
  timeZone: string;
  pinSession: boolean;
  /** What the reader may do that floor staff may not: discounts, voiding a payment. */
  powers: BillPowers;
  onChanged: () => Promise<void>;
}

/**
 * The **Bill** tab of a table's detail (P5-T03.b, UX §7, GROUP_ORDERING §8 and §12): the phones'
 * person cards with what staff need besides: who said they will pay for whom, what was recorded,
 * and **Record a payment** for one person, a note's people or everyone who still owes. Staff also
 * ask for the bill, open the table again and change the split here; managers and owners give and
 * take off discounts and void payments (P5-T03.c). Every amount owed is the API's; the screen
 * reads the bill again whenever the table changes.
 */
export function BillPanel({
  apiUrl,
  restaurantId,
  detail,
  timeZone,
  pinSession,
  powers,
  onChanged,
}: BillPanelProps) {
  const t = useTranslations('floor.bill');
  const query = useTableBill(restaurantId, detail.session.id, pinSession);
  const bill = query.data;

  if (!bill) {
    if (!query.isError) {
      return (
        <p role="status" className="text-small text-muted">
          {t('loading')}
        </p>
      );
    }
    return (
      <div className="flex flex-col items-start gap-2">
        <Alert tone="danger">{t('failed')}</Alert>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            void query.refetch();
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }
  return (
    <BillView
      bill={bill}
      stale={query.isError}
      apiUrl={apiUrl}
      restaurantId={restaurantId}
      detail={detail}
      timeZone={timeZone}
      pinSession={pinSession}
      powers={powers}
      onChanged={onChanged}
    />
  );
}

function BillView({
  bill,
  stale,
  apiUrl,
  restaurantId,
  detail,
  timeZone,
  pinSession,
  powers,
  onChanged,
}: BillPanelProps & { bill: StaffBill; stale: boolean }) {
  const t = useTranslations('floor.bill');
  const locale = useLocale();
  const money = useBillMoney(bill);
  const [recording, setRecording] = useState<PaymentDraft | null>(null);
  const [changing, setChanging] = useState<BillChange | null>(null);
  const cards = staffBillCards(bill, detail);
  const nameOf = (id: string) => personName(detail, id) || t('someone');
  const listOf = (ids: readonly string[]) => new Intl.ListFormat(locale).format(ids.map(nameOf));
  const waiting = detail.items
    .filter((line) => line.status === 'pending_approval')
    .reduce((sum, line) => sum + line.quantity, 0);
  const owes = new Set(owing(bill).map((card) => card.participantId));
  const { split, totals } = bill;
  const payments = bill.staff?.payments ?? [];
  const discounts = bill.staff?.discounts ?? [];
  const onBill = cards.length > 0;

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="staff-bill"
      data-version={bill.session.version}
      data-split={split.inForce}
    >
      {stale ? <Alert tone="danger">{t('stale')}</Alert> : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1 text-small text-muted">
          {bill.session.status === 'bill_requested' ? (
            <p className="font-semibold text-ink" data-testid="staff-bill-asked">
              {t('asked')}
            </p>
          ) : null}
          <p data-testid="staff-bill-split">{t(`split.${split.inForce}`)}</p>
          {split.chosen === 'custom' && split.inForce !== 'custom' ? (
            <p>{t('split.lapsed')}</p>
          ) : null}
          <p>
            {t(bill.money.rateLocked ? 'rateLocked' : 'rate', {
              rate: formatLbpRate(bill.money.lbpRate),
            })}
          </p>
          {waiting > 0 ? <p>{t('waiting', { count: waiting })}</p> : null}
        </div>
        <Button
          type="button"
          disabled={owes.size === 0}
          data-testid="record-payment"
          onClick={() => {
            setRecording(draftForAll(bill));
          }}
        >
          {t('record')}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <AskOrReopen
          restaurantId={restaurantId}
          sessionId={bill.session.id}
          asked={bill.session.status === 'bill_requested'}
          ready={onBill || waiting > 0}
          pinSession={pinSession}
          onChanged={onChanged}
        />
        {split.changeable && onBill ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="change-split"
            onClick={() => {
              setChanging({ kind: 'split' });
            }}
          >
            {t('split.change')}
          </Button>
        ) : null}
        {powers.discount && onBill ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="give-discount"
            onClick={() => {
              setChanging({ kind: 'discount', start: newDiscount('bill') });
            }}
          >
            {t('discounts.give')}
          </Button>
        ) : null}
        {onBill ? (
          <PrintBill
            apiUrl={apiUrl}
            restaurantId={restaurantId}
            sessionId={bill.session.id}
            pinSession={pinSession}
          />
        ) : null}
        {!split.changeable && detail.session.groupOrdering && onBill ? (
          <p className="text-caption text-muted">{t('split.locked')}</p>
        ) : null}
      </div>

      {/* A table staff asked the bill of opens again as a whole, everybody with it. */}
      {bill.session.status === 'open' && detail.billAskedIds.length > 0 ? (
        <AskedAlone
          restaurantId={restaurantId}
          sessionId={bill.session.id}
          people={detail.billAskedIds.map((id) => ({ id, name: nameOf(id) }))}
          pinSession={pinSession}
          onChanged={onChanged}
        />
      ) : null}

      {bill.notes.length > 0 ? (
        <section aria-labelledby="bill-notes" className="flex flex-col gap-2">
          <h2 id="bill-notes" className="text-body font-semibold">
            {t('notes.title')}
          </h2>
          <ul className="flex flex-col gap-2">
            {bill.notes.map((note) => (
              <li
                key={note.id}
                data-testid="staff-bill-note"
                className="flex flex-wrap items-center justify-between gap-2 rounded-sheet border border-border bg-card p-3"
              >
                <span className="min-w-0 text-small">
                  <bdi>
                    {t('notes.pays', {
                      name: nameOf(note.payerParticipantId),
                      people: listOf(note.forParticipantIds),
                    })}
                  </bdi>
                  {note.methodHint ? <> · {t(`method.${choiceOf(note.methodHint)}`)}</> : null}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!note.forParticipantIds.some((id) => owes.has(id))}
                  onClick={() => {
                    setRecording(draftFromNote(bill, note));
                  }}
                >
                  {t('recordFor', { name: nameOf(note.payerParticipantId) })}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {cards.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <li key={card.card.participantId}>
              <Card
                card={card}
                bill={bill}
                money={money}
                name={nameOf(card.card.participantId)}
                coveredBy={listOf(card.card.coveredByIds)}
                onRecord={() => {
                  setRecording(draftForPerson(bill, card.card.participantId));
                }}
                onDiscount={
                  powers.discount && card.card.itemsMinor > 0
                    ? () => {
                        setChanging({
                          kind: 'discount',
                          start: newDiscount('participant', card.card.participantId),
                        });
                      }
                    : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}

      {totals && cards.length > 0 ? (
        <div
          data-testid="staff-bill-total"
          className="flex items-start justify-between gap-3 rounded-sheet border border-border bg-card p-4"
        >
          <span className="flex flex-col gap-1">
            <span className="text-body font-semibold">{t('tableTotal')}</span>
            {totals.paidMinor > 0 ? (
              <PaidAndLeft money={money} paid={totals.paidMinor} left={totals.dueMinor} />
            ) : null}
            {totals.overpaidMinor > 0 ? (
              <span className="text-small font-semibold text-danger-text">
                {t('giveBack', { amount: money.base(totals.overpaidMinor) })}
              </span>
            ) : null}
            {totals.paidMinor > 0 && totals.dueMinor === 0 ? (
              <span className="text-small font-semibold" data-testid="staff-bill-settled">
                {t('settled')}
              </span>
            ) : null}
          </span>
          <Price {...money.both(totals)} />
        </div>
      ) : null}

      {discounts.length > 0 ? (
        <Discounts
          discounts={discounts}
          detail={detail}
          money={money}
          onRemove={
            powers.discount
              ? (discount) => {
                  setChanging({ kind: 'remove-discount', discount });
                }
              : undefined
          }
        />
      ) : null}

      {payments.length > 0 ? (
        <section aria-labelledby="bill-payments" className="flex flex-col gap-2">
          <h2 id="bill-payments" className="text-body font-semibold">
            {t('payments.title')}
          </h2>
          <ul className="flex flex-col gap-2">
            {payments.map((payment) => (
              <Payment
                key={payment.id}
                payment={payment}
                money={money}
                timeZone={timeZone}
                nameOf={nameOf}
                listOf={listOf}
                onVoid={
                  powers.voidPayment
                    ? () => {
                        setChanging({ kind: 'void-payment', payment });
                      }
                    : undefined
                }
              />
            ))}
          </ul>
        </section>
      ) : null}

      <RecordPaymentDialog
        start={recording}
        bill={bill}
        nameOf={nameOf}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setRecording(null);
        }}
        onChanged={onChanged}
      />
      <BillChangeDialog
        open={changing}
        bill={bill}
        detail={detail}
        money={money}
        nameOf={nameOf}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setChanging(null);
        }}
        onChanged={onChanged}
      />
    </div>
  );
}

/**
 * Asks for the bill for the table, or opens it again for a late dessert (GROUP_ORDERING §3.1).
 * One tap each: the other one undoes it.
 */
function AskOrReopen({
  restaurantId,
  sessionId,
  asked,
  ready,
  pinSession,
  onChanged,
}: {
  restaurantId: string;
  sessionId: string;
  asked: boolean;
  /** Something was sent: before that there is no bill to ask for. */
  ready: boolean;
  pinSession: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('floor.bill');
  const ask = useAskForBill(restaurantId, sessionId, pinSession);
  const reopen = useReopenTable(restaurantId, sessionId, pinSession);
  const { busy, save } = useBillSave(onChanged);
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      disabled={!asked && !ready}
      aria-disabled={busy}
      data-testid={asked ? 'reopen-table' : 'ask-for-bill'}
      onClick={() => {
        void (asked
          ? save(() => reopen(null), t('reopenDone'))
          : save(() => ask(null), t('askDone')));
      }}
    >
      {t(asked ? 'reopen' : 'ask')}
    </Button>
  );
}

/**
 * Where each phone orders on its own (ADR-070): who asked for their own bill, each with one tap that
 * lets them order again for a late dessert.
 */
function AskedAlone({
  restaurantId,
  sessionId,
  people,
  pinSession,
  onChanged,
}: {
  restaurantId: string;
  sessionId: string;
  people: readonly { id: string; name: string }[];
  pinSession: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('floor.bill.alone');
  const reopen = useReopenPerson(restaurantId, sessionId, pinSession);
  const { busy, save } = useBillSave(onChanged);
  return (
    <section aria-labelledby="bill-alone" className="flex flex-col gap-2">
      <h2 id="bill-alone" className="text-body font-semibold">
        {t('title')}
      </h2>
      <p className="text-small text-muted">{t('note')}</p>
      <ul className="flex flex-col gap-2">
        {people.map(({ id, name }) => (
          <li
            key={id}
            data-testid="bill-asked-alone"
            data-person={name}
            className="flex flex-wrap items-center justify-between gap-2 rounded-sheet border border-border bg-card p-3"
          >
            <bdi className="min-w-0 text-small font-semibold">{name}</bdi>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              aria-disabled={busy}
              data-testid="reopen-person"
              onClick={() => {
                void save(() => reopen(id), t('done', { name }));
              }}
            >
              {t('reopen', { name })}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The discounts in force and why; whoever may give one may take it off. */
function Discounts({
  discounts,
  detail,
  money,
  onRemove,
}: {
  discounts: readonly BillDiscount[];
  detail: TableDetail;
  money: BillMoney;
  onRemove: ((discount: BillDiscount) => void) | undefined;
}) {
  const t = useTranslations('floor.bill.discounts');
  const words = useDiscountWords(detail, money);
  return (
    <section aria-labelledby="bill-discounts" className="flex flex-col gap-2">
      <h2 id="bill-discounts" className="text-body font-semibold">
        {t('title')}
      </h2>
      <ul className="flex flex-col gap-2">
        {discounts.map((discount) => {
          const what = words.whole(discount);
          return (
            <li
              key={discount.id}
              data-testid="staff-discount"
              className="flex flex-wrap items-center justify-between gap-2 rounded-sheet border border-border bg-card p-3 text-small"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <bdi className="font-semibold">{what}</bdi>
                <span className="text-caption text-muted">
                  {t('reason', { reason: discount.reason })}
                </span>
              </span>
              {onRemove ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  data-testid="remove-discount"
                  aria-label={t('removeLabel', { discount: what })}
                  onClick={() => {
                    onRemove(discount);
                  }}
                >
                  {t('remove')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PaidAndLeft({ money, paid, left }: { money: BillMoney; paid: number; left: number }) {
  const t = useTranslations('floor.bill');
  return (
    <span className="text-caption text-muted" data-testid="staff-bill-left">
      {t('paidAndLeft', { paid: money.base(paid), left: money.base(left) })}
    </span>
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

/** One person's card, as their phone shows it, with **Record a payment** while they owe. */
function Card({
  card: { card, person, lines, status, owesAgain },
  bill: { money: settings, split },
  money,
  name,
  coveredBy,
  onRecord,
  onDiscount,
}: {
  card: StaffBillCard;
  bill: StaffBill;
  money: BillMoney;
  name: string;
  coveredBy: string;
  onRecord: () => void;
  onDiscount: (() => void) | undefined;
}) {
  const t = useTranslations('floor.bill');
  const locale = useLocale();
  const headingId = `bill-${card.participantId}`;
  const byPerson = split.inForce === 'by_person';
  return (
    <section
      data-testid="staff-bill-card"
      data-person={name}
      data-status={status ?? ''}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-sheet border border-border bg-card p-4"
    >
      <header className="flex flex-wrap items-center gap-3">
        <Avatar name={name} color={person?.color ?? SYSTEM_COLORS.allergenUnknown} />
        <h2 id={headingId} className="min-w-0 flex-1 truncate text-body font-semibold">
          <bdi>{name}</bdi>
        </h2>
        {status ? (
          <StatusChip tone={billStatusTone(status)}>
            {status === 'covered_by'
              ? t('status.coveredBy', { names: coveredBy })
              : t(`status.${status}`)}
          </StatusChip>
        ) : null}
      </header>
      {owesAgain ? <p className="text-small font-semibold">{t('owesAgain')}</p> : null}
      {lines.length > 0 ? (
        <>
          <ul className="flex flex-col gap-1 text-small">
            {lines.map(({ itemId, item, part, amountMinor }) => (
              <li key={itemId} className="flex items-baseline justify-between gap-3">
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
                        {t('quantity', { quantity: item.quantity })}
                      </span>{' '}
                      <bdi>{localized(item.name, locale)}</bdi>
                    </>
                  ) : (
                    t('dish')
                  )}
                </span>
                <bdi className="shrink-0 tabular-nums">{money.base(amountMinor)}</bdi>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-1 border-t border-border pt-2 text-small text-muted">
            {card.discountMinor > 0 ? (
              <Sum label={t('discount')}>{money.base(-card.discountMinor)}</Sum>
            ) : null}
            <Sum label={t('subtotal')}>{money.base(card.subtotalMinor)}</Sum>
            {card.serviceMinor > 0 ? (
              <Sum label={t('service', { percent: bpsToPercent(settings.serviceBps) })}>
                {money.base(card.serviceMinor)}
              </Sum>
            ) : null}
            {card.taxMinor > 0 && !settings.taxInclusive ? (
              <Sum label={t('taxAdded', { percent: bpsToPercent(settings.taxBps) })}>
                {money.base(card.taxMinor)}
              </Sum>
            ) : null}
            {byPerson ? null : <Sum label={t('had')}>{money.base(card.ownTotalMinor)}</Sum>}
            {card.taxMinor > 0 && settings.taxInclusive ? (
              <Sum label={t('taxIncluded')}>{money.base(card.taxMinor)}</Sum>
            ) : null}
          </dl>
        </>
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <span className="flex flex-col">
          <span className="text-body font-semibold">{t(byPerson ? 'total' : 'part')}</span>
          {card.paidMinor > 0 && card.dueMinor > 0 ? (
            <PaidAndLeft money={money} paid={card.paidMinor} left={card.dueMinor} />
          ) : null}
          {card.overpaidMinor > 0 ? (
            <span className="text-small font-semibold text-danger-text">
              {t('giveBack', { amount: money.base(card.overpaidMinor) })}
            </span>
          ) : null}
        </span>
        <Price {...money.both(card)} data-testid="staff-bill-card-total" />
      </div>
      {card.dueMinor > 0 ? (
        <Button type="button" variant="secondary" data-testid="record-person" onClick={onRecord}>
          {t('recordFor', { name })}
        </Button>
      ) : null}
      {onDiscount ? (
        <Button type="button" variant="ghost" data-testid="discount-person" onClick={onDiscount}>
          {t('discounts.givePerson', { name })}
        </Button>
      ) : null}
    </section>
  );
}

/** A payment as it was recorded; a voided one stays in the list, with why. */
function Payment({
  payment,
  money,
  timeZone,
  nameOf,
  listOf,
  onVoid,
}: {
  payment: RecordedPayment;
  money: BillMoney;
  timeZone: string;
  nameOf: (id: string) => string;
  listOf: (ids: readonly string[]) => string;
  onVoid: (() => void) | undefined;
}) {
  const t = useTranslations('floor.bill.payments');
  const tBill = useTranslations('floor.bill');
  const locale = useLocale();
  const voided = payment.voidedAt !== null;
  const cash = (amounts: RecordedPayment['tendered']) =>
    new Intl.ListFormat(locale).format(
      (amounts ?? []).map(({ currency, amount }) => money.cash(amount, currency)),
    );
  const people = listOf(payment.allocations.map((part) => part.participantId));
  const details = [
    payment.payerParticipantId
      ? t('forAndBy', { people, payer: nameOf(payment.payerParticipantId) })
      : t('for', { people }),
    payment.tendered?.length ? t('tendered', { cash: cash(payment.tendered) }) : null,
    payment.changeGiven?.length ? t('change', { cash: cash(payment.changeGiven) }) : null,
    payment.tipMinor > 0 ? t('tip', { amount: money.base(payment.tipMinor) }) : null,
    payment.referenceEnding ? t('reference', { ending: payment.referenceEnding }) : null,
    payment.referenceEnding === '' ? t('hasReference') : null,
  ].filter((detail): detail is string => detail !== null);
  return (
    <li
      data-testid="staff-payment"
      data-voided={voided ? 'true' : 'false'}
      className="flex flex-col gap-1 rounded-sheet border border-border bg-card p-3 text-small"
    >
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{tBill(`method.${choiceOf(payment.method)}`)}</span>
        <bdi className={`font-semibold tabular-nums ${voided ? 'text-muted line-through' : ''}`}>
          {money.base(payment.amountMinor)}
        </bdi>
        {voided ? <StatusChip tone="refused">{t('voided')}</StatusChip> : null}
        <span className="ms-auto text-caption text-muted">
          <bdi>{formatTime(payment.recordedAt, locale, timeZone)}</bdi>
        </span>
      </p>
      {details.map((detail) => (
        <p key={detail} className="text-caption text-muted">
          {detail}
        </p>
      ))}
      {payment.voidReason ? (
        <p className="text-caption text-danger-text">
          {t('voidReason', { reason: payment.voidReason })}
        </p>
      ) : null}
      {onVoid && !voided ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="self-start"
          data-testid="void-payment"
          onClick={onVoid}
        >
          {t('void')}
        </Button>
      ) : null}
    </li>
  );
}
