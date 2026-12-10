'use client';

import { useTranslations } from 'next-intl';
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
  useToast,
} from '@radd/ui';

import { useDeleteTable, useRegenerateQr } from './use-tables-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, isCode } from '@/lib/auth-errors';
import { type DiningTable } from '@/lib/tables';

/**
 * Gives a table a new QR code (ADR-043). The old printed code stops working at once, so the
 * dialog says so before anything happens; a lost or copied tent is the usual reason.
 */
export function RegenerateQrDialog({
  table,
  restaurantId,
  onClose,
  onDone,
  onGone,
}: {
  /** Null when closed. */
  table: DiningTable | null;
  restaurantId: string;
  onClose: () => void;
  onDone: (table: DiningTable) => void;
  onGone: () => Promise<void>;
}) {
  return (
    <AlertDialog
      open={table !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {table ? (
          <RegenerateBody
            key={table.id}
            table={table}
            restaurantId={restaurantId}
            onDone={onDone}
            onGone={onGone}
          />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RegenerateBody({
  table,
  restaurantId,
  onDone,
  onGone,
}: {
  table: DiningTable;
  restaurantId: string;
  onDone: (table: DiningTable) => void;
  onGone: () => Promise<void>;
}) {
  const t = useTranslations('tables.regenerate');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const regenerate = useRegenerateQr(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await regenerate(table.id);
    setPending(false);
    if (result.ok) {
      toast({ title: t('done', { label: table.label }), tone: 'success' });
      onDone(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onGone();
      return;
    }
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('title', { label: table.label })}</AlertDialogTitle>
      <AlertDialogDescription>{t('warning')}</AlertDialogDescription>
      {table.hasLiveSession ? <Alert tone="info">{t('inUse')}</Alert> : null}
      <FailureAlert failure={failure} />
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        <Button
          type="button"
          variant="danger"
          aria-disabled={pending}
          onClick={() => void confirm()}
        >
          {pending ? tCommon('working') : t('confirm')}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

/** Deletes a table. One with an open session cannot go until its bill is closed. */
export function DeleteTableDialog({
  table,
  restaurantId,
  onClose,
  onDeleted,
  onStale,
}: {
  /** Null when closed. */
  table: DiningTable | null;
  restaurantId: string;
  onClose: () => void;
  onDeleted: (table: DiningTable) => void;
  /** Reloads the floor, when the table changed under the owner. */
  onStale: () => Promise<void>;
}) {
  return (
    <AlertDialog
      open={table !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {table ? (
          <DeleteTableBody
            key={table.id}
            table={table}
            restaurantId={restaurantId}
            onDeleted={onDeleted}
            onStale={onStale}
          />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteTableBody({
  table,
  restaurantId,
  onDeleted,
  onStale,
}: {
  table: DiningTable;
  restaurantId: string;
  onDeleted: (table: DiningTable) => void;
  onStale: () => Promise<void>;
}) {
  const t = useTranslations('tables.deleteTable');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const remove = useDeleteTable(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const blocked = table.hasLiveSession;

  const confirm = async () => {
    if (pending || blocked) return;
    setPending(true);
    setFailure(null);
    const result = await remove(table.id);
    setPending(false);
    // Already deleted by someone else: the owner's wish is met all the same.
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('deleted', { label: table.label }), tone: 'success' });
      onDeleted(table);
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'TABLE_HAS_LIVE_SESSION')) await onStale();
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('title', { label: table.label })}</AlertDialogTitle>
      <AlertDialogDescription>{t('description')}</AlertDialogDescription>
      {blocked ? <Alert tone="info">{t('inUse')}</Alert> : null}
      <FailureAlert failure={failure} />
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        <Button
          type="button"
          variant="danger"
          aria-disabled={pending || blocked}
          onClick={() => void confirm()}
        >
          {pending ? tCommon('working') : t('confirm')}
        </Button>
      </AlertDialogFooter>
    </>
  );
}
