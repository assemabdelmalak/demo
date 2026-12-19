'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  Field,
  Input,
  useToast,
} from '@radd/ui';

import { useChangeQuantity, useRemoveLine } from './use-floor-api';
import { useFloorFailure } from './use-floor-failure';

import { localized, ownerName, type PendingLine, type PendingRound } from '@/lib/floor';
import { parseWholeNumber } from '@/lib/numbers';

const MAX_QUANTITY = 20;

interface LineDialogProps {
  /** Null when closed. */
  line: PendingLine | null;
  restaurantId: string;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/** A waiting line's quantity, before the order is decided ("make it one hummus, not two"). */
export function QuantityDialog(props: LineDialogProps) {
  const t = useTranslations('floor.quantity');
  return (
    <Dialog
      open={props.line !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {props.line ? <QuantityBody key={props.line.id} {...props} line={props.line} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function QuantityBody({
  line,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: LineDialogProps & { line: PendingLine }) {
  const t = useTranslations('floor.quantity');
  const tRound = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const change = useChangeQuantity(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [value, setValue] = useState(String(line.quantity));
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = localized(line.name, locale);

  const save = async () => {
    if (busy) return;
    const quantity = parseWholeNumber(value);
    if (quantity === null || quantity < 1 || quantity > MAX_QUANTITY) {
      setInvalid(true);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await change({ itemId: line.id, quantity });
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { name, quantity }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>{t('title', { name })}</DialogTitle>
      <Field
        label={t('label')}
        hint={t('hint', { max: MAX_QUANTITY })}
        error={invalid ? t('invalid', { max: MAX_QUANTITY }) : undefined}
      >
        {(control) => (
          <Input
            {...control}
            inputMode="numeric"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setInvalid(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save();
            }}
          />
        )}
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="button" aria-disabled={busy} onClick={() => void save()}>
          {busy ? tRound('working') : t('save')}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Takes a waiting line off its order, after a word with the table. The order's last line cannot
 * go this way: declining the order says why, which a silent removal would not.
 */
export function RemoveLineDialog(props: LineDialogProps & { round: PendingRound }) {
  return (
    <AlertDialog
      open={props.line !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <AlertDialogContent>
        {props.line ? <RemoveBody key={props.line.id} {...props} line={props.line} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RemoveBody({
  line,
  round,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
}: LineDialogProps & { line: PendingLine; round: PendingRound }) {
  const t = useTranslations('floor.remove');
  const tRound = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const remove = useRemoveLine(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = localized(line.name, locale);
  const owner = ownerName(round, line);
  const last = round.items.length === 1;

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await remove(line.id);
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { name }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <AlertDialogTitle>{t('title', { name })}</AlertDialogTitle>
      <AlertDialogDescription>
        {owner ? t('warningOf', { name: owner }) : t('warning')}
      </AlertDialogDescription>
      {last ? <Alert tone="info">{t('last')}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        {last ? null : (
          <Button
            type="button"
            variant="danger"
            aria-disabled={busy}
            onClick={() => void confirm()}
          >
            {busy ? tRound('working') : t('confirm')}
          </Button>
        )}
      </AlertDialogFooter>
    </>
  );
}
