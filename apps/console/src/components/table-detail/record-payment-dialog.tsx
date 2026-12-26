'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import {
  type CashAmount,
  type Currency,
  MAX_PAYMENT_REFERENCE_LENGTH,
  PAYMENT_CHOICES,
} from '@radd/shared';
import {
  Alert,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Field,
  Input,
  Label,
  Price,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@radd/ui';

import { useBillMoney } from './use-bill-money';
import { useRecordPayment } from './use-table-api';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import {
  type CashReading,
  cashText,
  exactCash,
  keepAsTip,
  owing,
  type PaymentDraft,
  readPayment,
  type StaffBill,
  togglePerson,
} from '@/lib/table-bill';

/** The choice of someone staff do not name; no person has this ID. */
const NOBODY = 'nobody';
const BOTH: readonly Currency[] = ['USD', 'LBP'];

export interface RecordPaymentDialogProps {
  /** Whom the payment starts with; null when closed. */
  start: PaymentDraft | null;
  bill: StaffBill;
  nameOf: (participantId: string) => string;
  restaurantId: string;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/**
 * **Record a payment** (P5-T03.b, ADR-072; GROUP_ORDERING §8, §12): who it pays for and how much,
 * how it was paid, a tip, and for cash the change calculator: what was handed over in dollars,
 * pounds or both, the change to give (staff pick a suggestion or type what they hand back), and
 * what does not come out yet. It cannot be saved until the money comes to the payment and its tip.
 */
export function RecordPaymentDialog(props: RecordPaymentDialogProps) {
  const t = useTranslations('floor.pay');
  return (
    <Dialog
      open={props.start !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')} data-testid="record-payment-dialog">
        {props.start ? <PaymentBody {...props} start={props.start} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PaymentBody({
  start,
  bill,
  nameOf,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: RecordPaymentDialogProps & { start: PaymentDraft }) {
  const t = useTranslations('floor.pay');
  const tMethod = useTranslations('floor.bill.method');
  const tRound = useTranslations('floor.round');
  const { toast } = useToast();
  const record = useRecordPayment(restaurantId, bill.session.id, pinSession);
  const failed = useFloorFailure(onChanged);
  const money = useBillMoney(bill);
  const ids = useId();
  const [draft, setDraft] = useState(start);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = readPayment(bill, draft);
  const parts = new Map(read.parts.map((part) => [part.participantId, part]));
  const people = owing(bill);

  const change = (next: Partial<PaymentDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setError(null);
  };

  const save = async () => {
    if (busy) return;
    if (!read.body) {
      setTried(true);
      return;
    }
    setBusy(true);
    setError(null);
    const amount = money.base(read.toPayMinor ?? 0);
    const result = await record(read.body);
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { amount }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>{t('title')}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>

      <fieldset className="flex flex-col gap-3">
        <legend className="pb-2 text-small font-semibold">{t('people')}</legend>
        {people.length === 0 ? <p className="text-small text-muted">{t('nobodyOwes')}</p> : null}
        {people.map(({ participantId, dueMinor }) => {
          const part = parts.get(participantId);
          const name = nameOf(participantId);
          const id = `${ids}-${participantId}`;
          const problem =
            part?.problem && (part.problem !== 'missing' || tried)
              ? t(`amount.${part.problem}`, { due: money.base(dueMinor) })
              : null;
          return (
            <div
              key={participantId}
              className="flex flex-col gap-1"
              data-testid="pay-person"
              data-person={name}
            >
              <div className="flex items-center gap-3">
                <Checkbox
                  id={id}
                  checked={part !== undefined}
                  onCheckedChange={(checked) => {
                    setDraft((current) => togglePerson(current, participantId, checked === true));
                    setError(null);
                  }}
                />
                <Label htmlFor={id} className="min-w-0 flex-1">
                  <bdi>{name}</bdi>{' '}
                  <span className="font-normal text-muted">
                    {t('owes', { amount: money.base(dueMinor) })}
                  </span>
                </Label>
                {part ? (
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    className="w-28 shrink-0"
                    aria-label={t('amount.label', { name })}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={problem ? `${id}-problem` : undefined}
                    value={part.text}
                    onChange={(event) => {
                      change({ people: { ...draft.people, [participantId]: event.target.value } });
                    }}
                  />
                ) : null}
              </div>
              {problem ? (
                <p
                  id={`${id}-problem`}
                  className="text-caption font-semibold text-danger-text"
                  data-testid="pay-person-problem"
                >
                  {problem}
                </p>
              ) : null}
            </div>
          );
        })}
        {tried && people.length > 0 && read.parts.length === 0 ? (
          <p role="alert" className="text-caption font-semibold text-danger-text">
            {t('chooseSomeone')}
          </p>
        ) : null}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <p id={`${ids}-method`} className="text-small font-semibold">
          {t('method')}
        </p>
        <SegmentedControl
          aria-labelledby={`${ids}-method`}
          value={draft.method}
          onValueChange={(value) => {
            const method = PAYMENT_CHOICES.find((choice) => choice === value);
            if (method) change({ method });
          }}
        >
          {PAYMENT_CHOICES.map((choice) => (
            <SegmentedControlItem key={choice} value={choice} data-testid={`pay-method-${choice}`}>
              {tMethod(choice)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      {read.toPayMinor === null ? null : (
        <div
          className="flex items-start justify-between gap-3 border-t border-border pt-3"
          data-testid="pay-total"
        >
          <span className="text-body font-semibold">
            {t(read.tipMinor > 0 ? 'toPayWithTip' : 'toPay')}
          </span>
          <Price {...money.price(read.toPayMinor)} className="shrink-0" />
        </div>
      )}

      {draft.method === 'cash' ? (
        <Cash
          draft={draft}
          bill={bill}
          cash={read.cash}
          toPayMinor={read.toPayMinor}
          tried={tried}
          onChange={change}
          onTip={(changeGiven) => {
            change(keepAsTip(bill, draft, changeGiven));
          }}
        />
      ) : (
        <Field
          label={t('reference')}
          hint={t('referenceHint')}
          error={read.referenceIsCard ? t('referenceIsCard') : undefined}
        >
          {(control) => (
            <Input
              {...control}
              autoComplete="off"
              maxLength={MAX_PAYMENT_REFERENCE_LENGTH}
              data-testid="pay-reference"
              value={draft.reference}
              onChange={(event) => {
                change({ reference: event.target.value });
              }}
            />
          )}
        </Field>
      )}

      <Field label={t('tip')} error={read.tipInvalid ? t('amount.invalid') : undefined}>
        {(control) => (
          <Input
            {...control}
            inputMode="decimal"
            autoComplete="off"
            className="w-28"
            data-testid="pay-tip"
            value={draft.tip}
            onChange={(event) => {
              change({ tip: event.target.value });
            }}
          />
        )}
      </Field>

      <Field label={t('payer')} hint={t('payerHint')}>
        {(control) => (
          <Select
            value={draft.payerId ?? NOBODY}
            onValueChange={(value) => {
              change({ payerId: value === NOBODY ? null : value });
            }}
          >
            <SelectTrigger {...control} data-testid="pay-payer">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOBODY}>{t('payerUnknown')}</SelectItem>
              {bill.people.map(({ participantId }) => (
                <SelectItem key={participantId} value={participantId}>
                  <bdi>{nameOf(participantId)}</bdi>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          aria-disabled={busy || read.body === null}
          className="aria-disabled:opacity-50"
          data-testid="pay-save"
          onClick={() => void save()}
        >
          {busy
            ? tRound('working')
            : read.toPayMinor === null
              ? t('save')
              : t('saveAmount', { amount: money.base(read.toPayMinor) })}
        </Button>
      </DialogFooter>
    </>
  );
}

const sameCash = (a: readonly CashAmount[], b: readonly CashAmount[]): boolean =>
  a.length === b.length &&
  a.every((cash) =>
    b.some((other) => other.currency === cash.currency && other.minor === cash.minor),
  );

/** The change calculator: the cash handed over, the change to give back, and whether it comes out. */
function Cash({
  draft,
  bill,
  cash,
  toPayMinor,
  tried,
  onChange,
  onTip,
}: {
  draft: PaymentDraft;
  bill: StaffBill;
  /** Null while the payment itself is not right. */
  cash: CashReading | null;
  toPayMinor: number | null;
  tried: boolean;
  onChange: (next: Partial<PaymentDraft>) => void;
  /** What is kept besides this change is a tip. */
  onTip: (changeGiven: readonly CashAmount[]) => void;
}) {
  const t = useTranslations('floor.pay.cash');
  const tPay = useTranslations('floor.pay');
  const money = useBillMoney(bill);
  const labelId = useId();
  const change = cash?.change ?? draft.change ?? cashText([]);
  const amountOf = (option: readonly CashAmount[]) =>
    option.map(({ currency, minor }) => money.cash(minor, currency)).join(' + ');
  const state = cash?.state ?? 'none';
  const difference = money.base(cash?.differenceMinor ?? 0);

  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-2 text-small font-semibold">{t('tendered')}</legend>
        <div className="grid grid-cols-2 gap-3">
          {BOTH.map((currency) => (
            <Field
              key={currency}
              label={t(`currency.${currency}`)}
              error={cash?.invalid.tendered.includes(currency) ? tPay('amount.invalid') : undefined}
            >
              {(control) => (
                <Input
                  {...control}
                  inputMode="decimal"
                  autoComplete="off"
                  data-testid={`pay-tendered-${currency}`}
                  value={draft.tendered[currency]}
                  onChange={(event) => {
                    // New cash, new change: what staff typed was for the cash before.
                    onChange({
                      tendered: { ...draft.tendered, [currency]: event.target.value },
                      change: null,
                    });
                  }}
                />
              )}
            </Field>
          ))}
        </div>
        {toPayMinor === null ? null : (
          <div className="flex flex-wrap items-center gap-2 text-small">
            <span className="text-muted">{t('exact')}</span>
            {exactCash(bill, toPayMinor).map((amount) => (
              <Button
                key={amount.currency}
                type="button"
                size="sm"
                variant="secondary"
                data-testid={`pay-exact-${amount.currency}`}
                onClick={() => {
                  onChange({ tendered: cashText([amount]), change: null });
                }}
              >
                <bdi>{money.cash(amount.minor, amount.currency)}</bdi>
              </Button>
            ))}
          </div>
        )}
      </fieldset>

      {cash && (cash.options.length > 0 || cash.changeGiven.length > 0 || draft.change !== null) ? (
        <fieldset className="flex flex-col gap-2" data-testid="pay-change">
          <legend className="pb-2 text-small font-semibold">
            {t('change', { amount: money.base(cash.changeMinor) })}
          </legend>
          {cash.options.length > 0 ? (
            <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
              <span id={labelId} className="sr-only">
                {t('suggestions')}
              </span>
              {cash.options.map((option) => (
                <Button
                  key={amountOf(option)}
                  type="button"
                  size="sm"
                  variant={sameCash(option, cash.changeGiven) ? 'primary' : 'secondary'}
                  aria-pressed={sameCash(option, cash.changeGiven)}
                  data-testid="pay-change-option"
                  onClick={() => {
                    onChange({ change: cashText(option) });
                  }}
                >
                  <bdi>{amountOf(option)}</bdi>
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="pay-all-tip"
                onClick={() => {
                  onTip([]);
                }}
              >
                {t('allTip')}
              </Button>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            {BOTH.map((currency) => (
              <Field
                key={currency}
                label={t(`given.${currency}`)}
                error={cash.invalid.change.includes(currency) ? tPay('amount.invalid') : undefined}
              >
                {(control) => (
                  <Input
                    {...control}
                    inputMode="decimal"
                    autoComplete="off"
                    data-testid={`pay-change-${currency}`}
                    value={change[currency]}
                    onChange={(event) => {
                      onChange({ change: { ...change, [currency]: event.target.value } });
                    }}
                  />
                )}
              </Field>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" data-testid="pay-cash" data-state={state}>
        <p
          role="status"
          className={cn(
            'text-small',
            state === 'right' || (state === 'none' && !tried)
              ? 'text-muted'
              : 'font-semibold text-danger-text',
          )}
        >
          {state === 'invalid' ? '' : t(`state.${state}`, { amount: difference })}
        </p>
        {cash && state === 'kept_too_much' ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="pay-keep-tip"
            onClick={() => {
              onTip(cash.changeGiven);
            }}
          >
            {t('keepTip')}
          </Button>
        ) : null}
      </div>
    </>
  );
}
