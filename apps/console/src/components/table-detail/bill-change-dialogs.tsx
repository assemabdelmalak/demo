'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { DISCOUNT_SCOPES, DISCOUNT_TYPES, MAX_BILL_REASON_LENGTH, SPLIT_MODES } from '@radd/shared';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Field,
  Input,
  Label,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@radd/ui';

import { type BillMoney } from './use-bill-money';
import { useBillSave } from './use-bill-save';
import { useDiscountWords } from './use-discount-words';
import { useApplyDiscount, useRemoveDiscount, useSetSplit, useVoidPayment } from './use-table-api';

import {
  type BillDiscount,
  billReason,
  type DiscountDraft,
  discountTargets,
  newSplit,
  readDiscount,
  readSplit,
} from '@/lib/bill-changes';
import { type RecordedPayment, type StaffBill } from '@/lib/table-bill';
import { type TableDetail } from '@/lib/table-detail';

/** What is being changed; null when no dialog is open. */
export type BillChange =
  | { kind: 'discount'; start: DiscountDraft }
  | { kind: 'remove-discount'; discount: BillDiscount }
  | { kind: 'void-payment'; payment: RecordedPayment }
  | { kind: 'split' };

export interface BillChangeDialogProps {
  open: BillChange | null;
  bill: StaffBill;
  detail: TableDetail;
  money: BillMoney;
  nameOf: (participantId: string) => string;
  restaurantId: string;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/**
 * The bill's other changes (P5-T03.c, ADR-072; GROUP_ORDERING §7.3, §8): a manager's discount,
 * taking one off, voiding a payment, and how the bill is split.
 */
export function BillChangeDialog(props: BillChangeDialogProps) {
  const t = useTranslations('floor.pay');
  const { open } = props;
  return (
    <Dialog
      open={open !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')} data-testid="bill-change-dialog">
        {open?.kind === 'discount' ? <DiscountBody {...props} start={open.start} /> : null}
        {open?.kind === 'remove-discount' ? (
          <RemoveDiscountBody {...props} discount={open.discount} />
        ) : null}
        {open?.kind === 'void-payment' ? (
          <VoidPaymentBody {...props} payment={open.payment} />
        ) : null}
        {open?.kind === 'split' ? <SplitBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Footer({
  busy,
  blocked = false,
  danger = false,
  label,
  onSave,
  onClose,
}: {
  busy: boolean;
  /** Something is missing: a press says what. */
  blocked?: boolean;
  danger?: boolean;
  label: string;
  onSave: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('floor.pay');
  const tRound = useTranslations('floor.round');
  return (
    <DialogFooter>
      <Button type="button" variant="secondary" onClick={onClose}>
        {t('cancel')}
      </Button>
      <Button
        type="button"
        variant={danger ? 'danger' : 'primary'}
        aria-disabled={busy || blocked}
        className="aria-disabled:opacity-50"
        data-testid="bill-change-save"
        onClick={onSave}
      >
        {busy ? tRound('working') : label}
      </Button>
    </DialogFooter>
  );
}

export function ReasonField({
  hint,
  error,
  value,
  onChange,
  onEnter,
}: {
  hint: string;
  error: string | undefined;
  value: string;
  onChange: (reason: string) => void;
  onEnter: () => void;
}) {
  const t = useTranslations('floor.discount');
  return (
    <Field label={t('reason')} hint={hint} error={error} required>
      {(control) => (
        <Input
          {...control}
          autoComplete="off"
          maxLength={MAX_BILL_REASON_LENGTH}
          data-testid="bill-change-reason"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onEnter();
          }}
        />
      )}
    </Field>
  );
}

/** What the discount is for, how much, and why. It says what is already taken off there. */
function DiscountBody({
  start,
  bill,
  detail,
  money,
  nameOf,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: BillChangeDialogProps & { start: DiscountDraft }) {
  const t = useTranslations('floor.discount');
  const locale = useLocale();
  const ids = useId();
  const words = useDiscountWords(detail, money);
  const apply = useApplyDiscount(restaurantId, bill.session.id, pinSession);
  const { busy, error, save } = useBillSave(onChanged, onClose);
  const [draft, setDraft] = useState(start);
  const [tried, setTried] = useState(false);
  const read = readDiscount(bill, draft);
  const targets = discountTargets(bill, draft.scope);
  const change = (next: Partial<DiscountDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
  };
  const submit = () => {
    const { body } = read;
    if (!body) {
      setTried(true);
      return;
    }
    void save(() => apply(body), t('done'));
  };
  const problem =
    read.problem === 'over'
      ? draft.type === 'percent'
        ? t('problem.overPercent')
        : t('problem.over', { cost: money.base(read.costMinor ?? 0) })
      : read.problem === 'invalid' || (read.problem === 'missing' && tried)
        ? t(`problem.${read.problem}`)
        : undefined;

  return (
    <>
      <DialogTitle>{t('title')}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>

      <div className="flex flex-col gap-1.5">
        <p id={`${ids}-scope`} className="text-small font-semibold">
          {t('scope')}
        </p>
        <SegmentedControl
          aria-labelledby={`${ids}-scope`}
          value={draft.scope}
          onValueChange={(value) => {
            const scope = DISCOUNT_SCOPES.find((entry) => entry === value);
            if (scope) change({ scope, targetId: null });
          }}
        >
          {/* The whole bill first: the others need a choice more. */}
          {[...DISCOUNT_SCOPES].reverse().map((scope) => (
            <SegmentedControlItem key={scope} value={scope} data-testid={`discount-for-${scope}`}>
              {t(`scopes.${scope}`)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      {draft.scope === 'bill' ? null : (
        <Field
          label={t(`which.${draft.scope}`)}
          error={tried && read.targetMissing ? t('targetMissing') : undefined}
          required
        >
          {(control) => (
            <Select
              value={read.targetMissing ? '' : (draft.targetId ?? '')}
              onValueChange={(targetId) => {
                change({ targetId });
              }}
            >
              <SelectTrigger {...control} data-testid="discount-target">
                <SelectValue placeholder={t('choose')} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((id) => (
                  <SelectItem key={id} value={id}>
                    <bdi>
                      {draft.scope === 'item'
                        ? words.target({ scope: 'item', targetId: id })
                        : nameOf(id)}
                    </bdi>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      )}

      {read.already.length > 0 ? (
        <p className="text-small font-semibold" data-testid="discount-already">
          {t('already', {
            discounts: new Intl.ListFormat(locale).format(read.already.map(words.amount)),
          })}
        </p>
      ) : null}

      <div className="flex flex-wrap items-start gap-3">
        <div className="flex flex-col gap-1.5">
          <p id={`${ids}-type`} className="text-small font-semibold">
            {t('type')}
          </p>
          <SegmentedControl
            aria-labelledby={`${ids}-type`}
            value={draft.type}
            onValueChange={(value) => {
              const type = DISCOUNT_TYPES.find((entry) => entry === value);
              // "10" percent is not "10" dollars: what was typed goes with the kind.
              if (type) change({ type, value: '' });
            }}
          >
            {DISCOUNT_TYPES.map((type) => (
              <SegmentedControlItem key={type} value={type} data-testid={`discount-${type}`}>
                {t(`types.${type}`)}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <Field label={t(`value.${draft.type}`)} error={problem} required>
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              autoComplete="off"
              className="w-28"
              data-testid="discount-value"
              value={draft.value}
              onChange={(event) => {
                change({ value: event.target.value });
              }}
            />
          )}
        </Field>
      </div>

      <ReasonField
        hint={t('reasonHint')}
        error={tried && read.reasonMissing ? t('reasonMissing') : undefined}
        value={draft.reason}
        onChange={(reason) => {
          change({ reason });
        }}
        onEnter={submit}
      />

      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Footer
        busy={busy}
        blocked={read.body === null}
        label={t('save')}
        onSave={submit}
        onClose={onClose}
      />
    </>
  );
}

function RemoveDiscountBody({
  discount,
  bill,
  detail,
  money,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: BillChangeDialogProps & { discount: BillDiscount }) {
  const t = useTranslations('floor.discount.remove');
  const words = useDiscountWords(detail, money);
  const remove = useRemoveDiscount(restaurantId, bill.session.id, pinSession);
  const { busy, error, save } = useBillSave(onChanged, onClose);
  return (
    <>
      <DialogTitle>{t('title')}</DialogTitle>
      <DialogDescription>
        <bdi>{words.whole(discount)}</bdi>
      </DialogDescription>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Footer
        busy={busy}
        danger
        label={t('confirm')}
        onSave={() => {
          void save(() => remove(discount.id), t('done'));
        }}
        onClose={onClose}
      />
    </>
  );
}

/** Takes a payment back, with a reason; it stays in the list, marked. */
function VoidPaymentBody({
  payment,
  bill,
  money,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: BillChangeDialogProps & { payment: RecordedPayment }) {
  const t = useTranslations('floor.voidPayment');
  const voidPayment = useVoidPayment(restaurantId, bill.session.id, pinSession);
  const { busy, error, save } = useBillSave(onChanged, onClose);
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const amount = money.base(payment.amountMinor);
  const submit = () => {
    const reason = billReason(text);
    if (reason === null) {
      setTried(true);
      return;
    }
    void save(() => voidPayment({ paymentId: payment.id, reason }), t('done', { amount }));
  };
  return (
    <>
      <DialogTitle>{t('title', { amount })}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      <ReasonField
        hint={t('reasonHint')}
        error={tried && billReason(text) === null ? t('reasonMissing') : undefined}
        value={text}
        onChange={setText}
        onEnter={submit}
      />
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Footer busy={busy} danger label={t('confirm')} onSave={submit} onClose={onClose} />
    </>
  );
}

/**
 * By person, equally, or a part for each person that staff type: a custom split cannot be saved
 * until nothing is left to share out (GROUP_ORDERING §7.3).
 */
function SplitBody({
  bill,
  money,
  nameOf,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: BillChangeDialogProps) {
  const t = useTranslations('floor.split');
  const ids = useId();
  const setSplit = useSetSplit(restaurantId, bill.session.id, pinSession);
  const { busy, error, save } = useBillSave(onChanged, onClose);
  const [draft, setDraft] = useState(() => newSplit(bill));
  const read = readSplit(bill, draft);
  const { leftMinor } = read;
  const submit = () => {
    const { body } = read;
    if (body) void save(() => setSplit(body), t('done'));
  };

  return (
    <>
      <DialogTitle>{t('title')}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      <SegmentedControl
        aria-label={t('title')}
        value={draft.mode}
        onValueChange={(value) => {
          const mode = SPLIT_MODES.find((entry) => entry === value);
          if (mode) setDraft((current) => ({ ...current, mode }));
        }}
      >
        {SPLIT_MODES.map((mode) => (
          <SegmentedControlItem key={mode} value={mode} data-testid={`split-${mode}`}>
            {t(`modes.${mode}`)}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <p className="text-small text-muted">{t(`hints.${draft.mode}`)}</p>

      {draft.mode === 'equal' ? (
        <div className="flex items-center gap-3">
          <Checkbox
            id={`${ids}-everyone`}
            checked={draft.includeEveryone}
            data-testid="split-everyone"
            onCheckedChange={(checked) => {
              setDraft((current) => ({ ...current, includeEveryone: checked === true }));
            }}
          />
          <Label htmlFor={`${ids}-everyone`}>{t('everyone')}</Label>
        </div>
      ) : null}

      {draft.mode === 'custom' ? (
        <>
          <ul className="flex flex-col gap-3">
            {read.parts.map(({ participantId, text, invalid }) => {
              const name = nameOf(participantId);
              const id = `${ids}-${participantId}`;
              return (
                <li key={participantId} data-testid="split-person" data-person={name}>
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={id} className="min-w-0 flex-1">
                      <bdi>{name}</bdi>
                    </Label>
                    <Input
                      id={id}
                      inputMode="decimal"
                      autoComplete="off"
                      className="w-28 shrink-0"
                      aria-invalid={invalid ? true : undefined}
                      aria-describedby={invalid ? `${id}-problem` : undefined}
                      value={text}
                      onChange={(event) => {
                        const typed = event.target.value;
                        setDraft((current) => ({
                          ...current,
                          amounts: { ...current.amounts, [participantId]: typed },
                        }));
                      }}
                    />
                  </div>
                  {invalid ? (
                    <p id={`${id}-problem`} className="text-caption font-semibold text-danger-text">
                      {t('invalid')}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p
            role="status"
            data-testid="split-left"
            data-left={leftMinor ?? ''}
            className={`text-small ${leftMinor === 0 ? 'text-muted' : 'font-semibold text-danger-text'}`}
          >
            {leftMinor === null
              ? ''
              : leftMinor === 0
                ? t('left.none')
                : t(leftMinor > 0 ? 'left.some' : 'left.over', {
                    amount: money.base(Math.abs(leftMinor)),
                  })}
          </p>
        </>
      ) : null}

      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Footer
        busy={busy}
        blocked={read.body === null}
        label={t('save')}
        onSave={submit}
        onClose={onClose}
      />
    </>
  );
}
