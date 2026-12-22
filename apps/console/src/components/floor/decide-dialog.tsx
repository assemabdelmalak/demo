'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Field,
  Input,
  SegmentedControl,
  SegmentedControlItem,
  StatusChip,
  Textarea,
  useToast,
} from '@radd/ui';

import { useDecideRound } from './use-floor-api';
import { useFloorFailure } from './use-floor-failure';

import {
  declineAll,
  decisionBody,
  decisionOutcome,
  isSoldOut,
  type LineChoice,
  localized,
  missingReasons,
  type PendingRound,
  startingChoices,
} from '@/lib/floor';

const REASON_MAX = 140;

export interface DecideDialogProps {
  open: boolean;
  round: PendingRound;
  restaurantId: string;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/**
 * Reviewing an order line by line (P4-T09.a; GROUP_ORDERING §3.3, E7): accept or decline each
 * line, each declined line with a reason the diner reads on their phone; "Decline all" turns the
 * whole order down with one reason; a note for the kitchen goes with what is accepted. A dish
 * switched off since it was sent starts declined with "Sold out" filled in (§5.4).
 */
export function DecideDialog(props: DecideDialogProps) {
  const t = useTranslations('floor.decide');
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')} className="max-w-xl">
        {props.open ? <DecideBody key={props.round.round.id} {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DecideBody({ round, restaurantId, pinSession, onClose, onChanged }: DecideDialogProps) {
  const t = useTranslations('floor.decide');
  const tRound = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const decide = useDecideRound(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [choices, setChoices] = useState<LineChoice[]>(() =>
    startingChoices(round, t('soldOutReason')),
  );
  const [allReason, setAllReason] = useState('');
  const [kitchenNote, setKitchenNote] = useState('');
  const [showMissing, setShowMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const outcome = decisionOutcome(choices);
  const missing = new Set(missingReasons(choices));
  const label = round.tableLabel;
  const number = round.round.number;

  const update = (itemId: string, change: Partial<LineChoice>) => {
    setChoices((current) =>
      current.map((choice) => (choice.itemId === itemId ? { ...choice, ...change } : choice)),
    );
  };

  const submit = async () => {
    if (busy) return;
    if (missing.size > 0) {
      setShowMissing(true);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await decide({
      roundId: round.round.id,
      body: decisionBody(choices, outcome === 'none' ? '' : kitchenNote),
    });
    setBusy(false);
    if (result.ok) {
      toast({ title: t(`done.${outcome}`, { label, number }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    const message = failed(result.failure);
    if (
      result.failure.kind === 'code' &&
      ['ROUND_ALREADY_DECIDED', 'ROUND_OUT_OF_DATE', 'SESSION_CLOSED', 'NOT_FOUND'].includes(
        result.failure.code,
      )
    ) {
      onClose();
      return;
    }
    setError(message);
  };

  return (
    <>
      <DialogTitle>{tRound('title', { label, number })}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      <div className="flex flex-wrap items-end gap-2 rounded-input border border-border p-3">
        <Field label={t('allReason')} className="min-w-0 flex-1">
          {(control) => (
            <Input
              {...control}
              value={allReason}
              maxLength={REASON_MAX}
              onChange={(event) => {
                setAllReason(event.target.value);
              }}
            />
          )}
        </Field>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setChoices((current) => declineAll(current, allReason));
            setShowMissing(allReason.trim() === '');
          }}
        >
          {t('declineAll')}
        </Button>
      </div>
      <ul className="flex flex-col gap-3">
        {round.items.map((line) => {
          const choice = choices.find((candidate) => candidate.itemId === line.id);
          if (!choice) return null;
          const name = localized(line.name, locale);
          const groupId = `decide-${line.id}`;
          return (
            <li
              key={line.id}
              data-testid="decide-line"
              data-item={line.id}
              className="flex flex-col gap-2 rounded-input border border-border p-3"
            >
              <p id={groupId} className="flex flex-wrap items-center gap-2 font-semibold">
                <span>{tRound('quantity', { quantity: line.quantity })}</span>
                <span>{name}</span>
                {isSoldOut(line) ? (
                  <StatusChip tone="refused">{tRound('soldOut')}</StatusChip>
                ) : null}
              </p>
              <SegmentedControl
                aria-labelledby={groupId}
                value={choice.accept ? 'accept' : 'decline'}
                onValueChange={(value) => {
                  update(line.id, { accept: value === 'accept' });
                }}
              >
                <SegmentedControlItem value="accept">{t('accept')}</SegmentedControlItem>
                <SegmentedControlItem value="decline">{t('decline')}</SegmentedControlItem>
              </SegmentedControl>
              {choice.accept ? null : (
                <Field
                  label={t('reason', { name })}
                  hint={t('reasonHint')}
                  error={showMissing && missing.has(line.id) ? t('reasonMissing') : undefined}
                  required
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={choice.reason}
                      maxLength={REASON_MAX}
                      onChange={(event) => {
                        update(line.id, { reason: event.target.value });
                      }}
                    />
                  )}
                </Field>
              )}
            </li>
          );
        })}
      </ul>
      {outcome === 'none' ? null : (
        <Field label={t('kitchenNote')} hint={t('kitchenNoteHint')}>
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              value={kitchenNote}
              maxLength={REASON_MAX}
              onChange={(event) => {
                setKitchenNote(event.target.value);
              }}
            />
          )}
        </Field>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          variant={outcome === 'none' ? 'danger' : 'primary'}
          aria-disabled={busy}
          onClick={() => void submit()}
        >
          {busy
            ? tRound('working')
            : t(`submit.${outcome}`, {
                accepted: choices.filter((choice) => choice.accept).length,
                total: choices.length,
              })}
        </Button>
      </DialogFooter>
    </>
  );
}
