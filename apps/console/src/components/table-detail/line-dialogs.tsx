'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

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
  useToast,
} from '@radd/ui';

import { useMoveLine, useShareLine, useVoidLine } from './use-table-api';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import { localized } from '@/lib/floor';
import { activePeople, type DetailLine, personName, type TableDetail } from '@/lib/table-detail';

export type LineAction = 'move' | 'share' | 'void';

export interface LineDialogProps {
  /** The line and what to do with it; null when closed. */
  open: { line: DetailLine; action: LineAction } | null;
  detail: TableDetail;
  restaurantId: string;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/** Move, share or void one line of the table (P4-T09.b, GROUP_ORDERING §5, §6). */
export function LineDialog(props: LineDialogProps) {
  const t = useTranslations('floor.detail');
  const action = props.open?.action;
  return (
    <Dialog
      open={props.open !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t(`${action ?? 'move'}.close`)}>
        {props.open ? (
          action === 'move' ? (
            <MoveBody key={props.open.line.id} {...props} line={props.open.line} />
          ) : action === 'share' ? (
            <ShareBody key={props.open.line.id} {...props} line={props.open.line} />
          ) : (
            <VoidBody key={props.open.line.id} {...props} line={props.open.line} />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

type BodyProps = LineDialogProps & { line: DetailLine };

/** Gives the line to someone else at the table; their phone shows it at once. */
function MoveBody({ line, detail, restaurantId, pinSession, onClose, onChanged }: BodyProps) {
  const t = useTranslations('floor.detail.move');
  const tRound = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const move = useMoveLine(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = localized(line.name, locale);
  const others = activePeople(detail).filter((person) => person.id !== line.participantId);

  const pick = async (participantId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await move({ itemId: line.id, toParticipantId: participantId });
    setBusy(false);
    if (result.ok) {
      toast({
        title: t('done', { name, person: personName(detail, participantId) }),
        tone: 'success',
      });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>{t('title', { name })}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      {others.length === 0 ? (
        <p className="text-small text-muted">{t('nobody')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {others.map((person) => (
            <li key={person.id}>
              <Button
                type="button"
                variant="secondary"
                className="w-full justify-start"
                aria-disabled={busy}
                onClick={() => void pick(person.id)}
              >
                <bdi>{person.displayName}</bdi>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {busy ? <p className="text-caption text-muted">{tRound('working')}</p> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Who shares the line, in equal parts; the owner always does. Custom portions stay on the diner's
 * phone for now (ADR-064, P4-T09.b section): staff tick people, which covers splitting a plate.
 */
function ShareBody({ line, detail, restaurantId, pinSession, onClose, onChanged }: BodyProps) {
  const t = useTranslations('floor.detail.share');
  const tRound = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const share = useShareLine(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [chosen, setChosen] = useState<string[]>(() =>
    line.shares.length > 0 ? line.shares.map((entry) => entry.participantId) : [line.participantId],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = localized(line.name, locale);
  const owner = personName(detail, line.participantId);
  const people = activePeople(detail);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const participantIds = people
      .map((person) => person.id)
      .filter((id) => id === line.participantId || chosen.includes(id));
    const result = await share({ itemId: line.id, participantIds });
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
      <DialogTitle>{t('title', { name })}</DialogTitle>
      <DialogDescription>{t('intro', { owner })}</DialogDescription>
      <ul className="flex flex-col gap-3">
        {people.map((person) => {
          const id = `share-${line.id}-${person.id}`;
          const isOwner = person.id === line.participantId;
          return (
            <li key={person.id} className="flex items-center gap-3">
              <Checkbox
                id={id}
                checked={isOwner || chosen.includes(person.id)}
                disabled={isOwner}
                onCheckedChange={(checked) => {
                  setChosen((current) =>
                    checked === true
                      ? [...current, person.id]
                      : current.filter((entry) => entry !== person.id),
                  );
                }}
              />
              <Label htmlFor={id}>
                <bdi>{isOwner ? t('owner', { name: person.displayName }) : person.displayName}</bdi>
              </Label>
            </li>
          );
        })}
      </ul>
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

/** Takes a line the restaurant took on off the bill, with a reason that is kept. */
function VoidBody({ line, restaurantId, pinSession, onClose, onChanged }: BodyProps) {
  const t = useTranslations('floor.detail.void');
  const tRound = useTranslations('floor.round');
  const locale = useLocale();
  const { toast } = useToast();
  const voidLine = useVoidLine(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = localized(line.name, locale);

  const confirm = async () => {
    if (busy) return;
    if (reason.trim() === '') {
      setMissing(true);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await voidLine({ itemId: line.id, reason: reason.trim() });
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
      <DialogTitle>{t('title', { name })}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      <Field
        label={t('reason')}
        hint={t('reasonHint')}
        error={missing ? t('reasonMissing') : undefined}
        required
      >
        {(control) => (
          <Input
            {...control}
            maxLength={140}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              setMissing(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void confirm();
            }}
          />
        )}
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="button" variant="danger" aria-disabled={busy} onClick={() => void confirm()}>
          {busy ? tRound('working') : t('confirm')}
        </Button>
      </DialogFooter>
    </>
  );
}
