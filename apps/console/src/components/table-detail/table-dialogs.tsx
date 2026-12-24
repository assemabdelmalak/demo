'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { participantNameSchema } from '@radd/shared';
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
  useToast,
} from '@radd/ui';

import { useAddGuest, useCloseTable, useRemovePerson, useTransferTable } from './use-table-api';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import { floorLinks } from '@/lib/navigation';
import { type DetailPerson, type TableDetail } from '@/lib/table-detail';

interface TableDialogProps {
  open: boolean;
  detail: TableDetail;
  restaurantId: string;
  pinSession: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

/** A person at the table without a phone (GROUP_ORDERING E16), marked as added by staff. */
export function GuestDialog(props: TableDialogProps) {
  const t = useTranslations('floor.detail.guest');
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {props.open ? <GuestBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function GuestBody({ detail, restaurantId, pinSession, onClose, onChanged }: TableDialogProps) {
  const t = useTranslations('floor.detail.guest');
  const tRound = useTranslations('floor.round');
  const { toast } = useToast();
  const add = useAddGuest(restaurantId, detail.session.id, pinSession);
  const failed = useFloorFailure(onChanged);
  const [name, setName] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (busy) return;
    const parsed = participantNameSchema.safeParse(name);
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await add(parsed.data);
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { name: parsed.data }), tone: 'success' });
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
      <Field
        label={t('name')}
        hint={t('nameHint')}
        error={invalid ? t('nameMissing') : undefined}
        required
      >
        {(control) => (
          <Input
            {...control}
            autoComplete="off"
            maxLength={48}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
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

/** The whole party moves to a free table (E14); the screen then shows the new table's number. */
export function TransferDialog(props: TableDialogProps) {
  const t = useTranslations('floor.detail.transfer');
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {props.open ? <TransferBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function TransferBody({ detail, restaurantId, pinSession, onClose, onChanged }: TableDialogProps) {
  const t = useTranslations('floor.detail.transfer');
  const tRound = useTranslations('floor.round');
  const { toast } = useToast();
  const transfer = useTransferTable(restaurantId, detail.session.id, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (tableId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await transfer(tableId);
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { label: result.data.table.label }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>{t('title', { label: detail.table.label })}</DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      {detail.freeTables.length === 0 ? (
        <p className="text-small text-muted">{t('none')}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {detail.freeTables.map((table) => (
            <li key={table.id}>
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                aria-disabled={busy}
                onClick={() => void pick(table.id)}
              >
                <bdi>{t('table', { label: table.label })}</bdi>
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
 * Closes the table (P4-T12, GROUP_ORDERING §3.1): every phone at it shows the thank-you screen and
 * the next scan opens a new session. Calls not yet done are cancelled; an order still waiting for
 * a decision is refused, so staff decide it first. Back to the floor once it is done.
 */
export function CloseDialog(props: TableDialogProps) {
  const t = useTranslations('floor.detail.close');
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('cancel')}>
        {props.open ? <CloseBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function CloseBody({ detail, restaurantId, pinSession, onClose, onChanged }: TableDialogProps) {
  const t = useTranslations('floor.detail.close');
  const tRound = useTranslations('floor.round');
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const close = useCloseTable(restaurantId, detail.session.id, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await close(null);
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { label: detail.table.label }), tone: 'success' });
      onClose();
      router.push(floorLinks(pathname, restaurantId).floor);
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>
        <bdi>{t('title', { label: detail.table.label })}</bdi>
      </DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          variant="danger"
          aria-disabled={busy}
          data-testid="close-table-confirm"
          onClick={() => void confirm()}
        >
          {busy ? tRound('working') : t('confirm')}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Takes someone off the table, or turns away someone waiting (P4-T12, GROUP_ORDERING §3.4): only
 * once their sent dishes went to someone else, which the screen offers only then.
 */
export function RemoveDialog(props: TableDialogProps & { person: DetailPerson | null }) {
  const t = useTranslations('floor.detail.remove');
  return (
    <Dialog
      open={props.open && props.person !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('cancel')}>
        {props.open && props.person ? <RemoveBody {...props} person={props.person} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RemoveBody({
  detail,
  restaurantId,
  pinSession,
  onClose,
  onChanged,
  person,
}: TableDialogProps & { person: DetailPerson }) {
  const t = useTranslations('floor.detail.remove');
  const tRound = useTranslations('floor.round');
  const { toast } = useToast();
  const remove = useRemovePerson(restaurantId, detail.session.id, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await remove(person.id);
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { name: person.displayName }), tone: 'success' });
      onClose();
      await onChanged();
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>
        <bdi>{t('title', { name: person.displayName })}</bdi>
      </DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          variant="danger"
          aria-disabled={busy}
          data-testid="remove-person-confirm"
          onClick={() => void confirm()}
        >
          {busy ? tRound('working') : t('confirm')}
        </Button>
      </DialogFooter>
    </>
  );
}
