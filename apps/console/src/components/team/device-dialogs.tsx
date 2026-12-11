'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { type Path, useForm } from 'react-hook-form';

import { type CreateStaffDeviceInput } from '@radd/shared';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  useToast,
} from '@radd/ui';

import { type Refresh } from './member-dialogs';
import { useRememberedDevice } from './use-remembered-device';
import { useRegisterDevice, useRevokeDevice } from './use-team-api';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, isCode } from '@/lib/auth-errors';
import { serverFieldErrors } from '@/lib/restaurant-settings';
import { type DeviceForm, deviceResolver, type StaffDevice } from '@/lib/team';

/**
 * Registers the browser in use as a shared tablet of the restaurant (ADR-026). The API keeps
 * the tablet's secret in a cookie only it can read; the page remembers which tablet this is.
 * Registering again replaces what this browser remembered.
 */
export function RegisterDeviceDialog({
  open,
  restaurantId,
  onClose,
  onRegistered,
}: {
  open: boolean;
  restaurantId: string;
  onClose: () => void;
  onRegistered: Refresh;
}) {
  const t = useTranslations('team.devices');
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {open ? <RegisterBody restaurantId={restaurantId} onRegistered={onRegistered} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RegisterBody({
  restaurantId,
  onRegistered,
}: {
  restaurantId: string;
  onRegistered: Refresh;
}) {
  const t = useTranslations('team.devices');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const registerDevice = useRegisterDevice(restaurantId);
  const { remember } = useRememberedDevice();
  const [failure, setFailure] = useState<Failure | null>(null);
  const form = useForm<DeviceForm, unknown, CreateStaffDeviceInput>({
    resolver: deviceResolver,
    defaultValues: { name: '' },
  });
  const {
    register,
    formState: { errors, isSubmitting },
  } = form;

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = await registerDevice(input);
    if (result.ok) {
      remember({
        id: result.data.id,
        name: result.data.name,
        restaurantId: result.data.restaurantId,
      });
      toast({ title: t('registered', { name: result.data.name }), tone: 'success' });
      await onRegistered();
      return;
    }
    if (signedOut(result.failure)) return;
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      form.setError(path as Path<DeviceForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <>
      <DialogTitle>{t('registerTitle')}</DialogTitle>
      <DialogDescription>{t('registerBody')}</DialogDescription>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Field
          label={t('name')}
          hint={t('nameHint')}
          required
          error={message('deviceName', errors.name)}
        >
          {(wiring) => <Input {...wiring} autoComplete="off" {...register('name')} />}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton pending={isSubmitting}>{t('register')}</SubmitButton>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              {t('cancel')}
            </Button>
          </DialogClose>
        </div>
      </form>
    </>
  );
}

/** Revokes a tablet: whoever is switched in on it is signed out, and it can no longer switch. */
export function RevokeDeviceDialog({
  device,
  onClose,
  onRevoked,
}: {
  device: StaffDevice | null;
  onClose: () => void;
  onRevoked: Refresh;
}) {
  return (
    <AlertDialog
      open={device !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {device ? <RevokeBody key={device.id} device={device} onRevoked={onRevoked} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RevokeBody({ device, onRevoked }: { device: StaffDevice; onRevoked: Refresh }) {
  const t = useTranslations('team.devices');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const revoke = useRevokeDevice();
  const remembered = useRememberedDevice();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await revoke(device.id);
    setPending(false);
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      if (remembered.device?.id === device.id) remembered.forget();
      toast({ title: t('revoked', { name: device.name }), tone: 'success' });
      await onRevoked();
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('revokeTitle', { name: device.name })}</AlertDialogTitle>
      <AlertDialogDescription>{t('revokeBody')}</AlertDialogDescription>
      <FailureAlert failure={failure} />
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        <Button
          type="button"
          variant="danger"
          aria-disabled={pending}
          onClick={() => void confirm()}
        >
          {pending ? tCommon('working') : t('confirmRevoke')}
        </Button>
      </AlertDialogFooter>
    </>
  );
}
