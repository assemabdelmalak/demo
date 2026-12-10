'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Controller, type Path, useForm } from 'react-hook-form';

import {
  type CreateInvitationInput,
  type InvitableRole,
  type SetMemberPinInput,
} from '@radd/shared';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@radd/ui';

import {
  useInvite,
  useRemoveMember,
  useRemovePin,
  useSetPin,
  useUpdateMember,
  useWithdrawInvitation,
} from './use-team-api';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, isCode } from '@/lib/auth-errors';
import { serverFieldErrors } from '@/lib/restaurant-settings';
import {
  type InviteForm,
  inviteResolver,
  type MemberChange,
  type MemberForm,
  type MemberFormOutput,
  memberInput,
  memberResolver,
  memberToForm,
  type PendingInvitation,
  type PinForm,
  pinResolver,
  shownName,
  type TeamMember,
} from '@/lib/team';

/** What a dialog reports back to the page once the server has answered. */
export type Refresh = () => Promise<void>;

// ── Invite ──────────────────────────────────────────────────────────────────────────────────

/**
 * Invites someone by email with a role the caller may give (ADR-025). Inviting an address
 * again replaces the earlier invitation and its link, so this is also "send again".
 */
export function InviteDialog({
  open,
  roles,
  onClose,
  onInvited,
}: {
  open: boolean;
  roles: InvitableRole[];
  onClose: () => void;
  onInvited: Refresh;
}) {
  const t = useTranslations('team.invite');
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {open ? <InviteBody roles={roles} onInvited={onInvited} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function InviteBody({ roles, onInvited }: { roles: InvitableRole[]; onInvited: Refresh }) {
  const t = useTranslations('team.invite');
  const tRoles = useTranslations('roleBadge');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const invite = useInvite();
  const [failure, setFailure] = useState<Failure | null>(null);
  const form = useForm<InviteForm, unknown, CreateInvitationInput>({
    resolver: inviteResolver,
    defaultValues: { email: '', role: roles.includes('staff') ? 'staff' : (roles[0] ?? 'staff') },
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting },
  } = form;

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = await invite(input);
    if (result.ok) {
      toast({ title: t('sent', { email: input.email }), tone: 'success' });
      await onInvited();
      return;
    }
    if (signedOut(result.failure)) return;
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      form.setError(path as Path<InviteForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <>
      <DialogTitle>{t('title')}</DialogTitle>
      <DialogDescription>{t('hint')}</DialogDescription>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Field label={t('email')} required error={message('email', errors.email)}>
          {(wiring) => (
            <Input
              {...wiring}
              type="email"
              autoComplete="off"
              inputMode="email"
              dir="ltr"
              {...register('email')}
            />
          )}
        </Field>
        <Field
          label={t('role')}
          hint={t(roles.includes('manager') ? 'roleHintAll' : 'roleHintFloor')}
        >
          {(wiring) => (
            <Controller
              control={control}
              name="role"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((role) => (
                      <SelectItem key={role} value={role}>
                        {tRoles(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton pending={isSubmitting}>{t('submit')}</SubmitButton>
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

/** Withdraws a pending invitation, so its link stops working. */
export function WithdrawInvitationDialog({
  invitation,
  onClose,
  onWithdrawn,
}: {
  invitation: PendingInvitation | null;
  onClose: () => void;
  onWithdrawn: Refresh;
}) {
  return (
    <AlertDialog
      open={invitation !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {invitation ? (
          <WithdrawBody key={invitation.id} invitation={invitation} onWithdrawn={onWithdrawn} />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function WithdrawBody({
  invitation,
  onWithdrawn,
}: {
  invitation: PendingInvitation;
  onWithdrawn: Refresh;
}) {
  const t = useTranslations('team.invitations');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const withdraw = useWithdrawInvitation();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await withdraw(invitation.id);
    setPending(false);
    // Already answered, expired or withdrawn by someone else: there is nothing left to withdraw.
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('withdrawn'), tone: 'success' });
      await onWithdrawn();
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('withdrawTitle')}</AlertDialogTitle>
      <AlertDialogDescription>
        {t.rich('withdrawBody', {
          address: invitation.email,
          email: (chunks) => <bdi>{chunks}</bdi>,
        })}
      </AlertDialogDescription>
      <FailureAlert failure={failure} />
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        <Button
          type="button"
          variant="danger"
          aria-disabled={pending}
          onClick={() => void confirm()}
        >
          {pending ? tCommon('working') : t('confirmWithdraw')}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

// ── Change role and name ────────────────────────────────────────────────────────────────────

export function EditMemberDialog({
  member,
  roles,
  onClose,
  onSaved,
  onGone,
}: {
  member: TeamMember | null;
  /** The roles the caller may give this member, the current one included. */
  roles: TeamMember['role'][];
  onClose: () => void;
  onSaved: (id: string, change: MemberChange) => void;
  onGone: Refresh;
}) {
  const t = useTranslations('team.edit');
  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {member ? (
          <EditMemberBody
            key={member.id}
            member={member}
            roles={roles}
            onClose={onClose}
            onSaved={onSaved}
            onGone={onGone}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EditMemberBody({
  member,
  roles,
  onClose,
  onSaved,
  onGone,
}: {
  member: TeamMember;
  roles: TeamMember['role'][];
  onClose: () => void;
  onSaved: (id: string, change: MemberChange) => void;
  onGone: Refresh;
}) {
  const t = useTranslations('team.edit');
  const tRoles = useTranslations('roleBadge');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const update = useUpdateMember();
  const [failure, setFailure] = useState<Failure | null>(null);
  const form = useForm<MemberForm, unknown, MemberFormOutput>({
    resolver: memberResolver,
    defaultValues: memberToForm(member),
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting },
  } = form;

  const submit = form.handleSubmit(async (checked) => {
    setFailure(null);
    const input = memberInput(member, checked);
    if (!input) {
      onClose();
      return;
    }
    const result = await update(member.id, input);
    if (result.ok) {
      toast({ title: t('saved', { name: member.name }), tone: 'success' });
      onSaved(member.id, result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onGone();
      return;
    }
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      form.setError(path as Path<MemberForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <>
      <DialogTitle>{t('title', { name: member.name })}</DialogTitle>
      <DialogDescription>
        <bdi>{member.email}</bdi>
      </DialogDescription>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Field label={t('role')} hint={t('roleHint')}>
          {(wiring) => (
            <Controller
              control={control}
              name="role"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((role) => (
                      <SelectItem key={role} value={role}>
                        {tRoles(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>
        <Field
          label={t('displayName')}
          hint={t('displayNameHint', { name: member.name })}
          error={message('displayName', errors.displayName)}
        >
          {(wiring) => <Input {...wiring} autoComplete="off" {...register('displayName')} />}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton pending={isSubmitting}>{t('save')}</SubmitButton>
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

// ── Remove ──────────────────────────────────────────────────────────────────────────────────

/** Removes a member: they are signed out of this organisation at once, on every device. */
export function RemoveMemberDialog({
  member,
  onClose,
  onRemoved,
}: {
  member: TeamMember | null;
  onClose: () => void;
  onRemoved: Refresh;
}) {
  return (
    <AlertDialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {member ? <RemoveBody key={member.id} member={member} onRemoved={onRemoved} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RemoveBody({ member, onRemoved }: { member: TeamMember; onRemoved: Refresh }) {
  const t = useTranslations('team.remove');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const remove = useRemoveMember();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await remove(member.id);
    setPending(false);
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('removed', { name: member.name }), tone: 'success' });
      await onRemoved();
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('title', { name: member.name })}</AlertDialogTitle>
      <AlertDialogDescription>{t('body')}</AlertDialogDescription>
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

// ── PIN ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Sets or replaces a staff or kitchen member's quick-switch PIN. A new PIN also turns a PIN that
 * was switched off after too many wrong tries back on. The PIN is never shown again.
 */
export function PinDialog({
  member,
  onClose,
  onSaved,
}: {
  member: TeamMember | null;
  onClose: () => void;
  onSaved: Refresh;
}) {
  const t = useTranslations('team.pin');
  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {member ? <PinBody key={member.id} member={member} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PinBody({ member, onSaved }: { member: TeamMember; onSaved: Refresh }) {
  const t = useTranslations('team.pin');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const setPin = useSetPin();
  const [failure, setFailure] = useState<Failure | null>(null);
  const form = useForm<PinForm, unknown, SetMemberPinInput>({
    resolver: pinResolver,
    defaultValues: { pin: '' },
  });
  const {
    register,
    formState: { errors, isSubmitting },
  } = form;
  const name = shownName(member);

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = await setPin(member.id, input);
    if (result.ok) {
      toast({ title: t('saved', { name }), tone: 'success' });
      await onSaved();
      return;
    }
    if (signedOut(result.failure)) return;
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      form.setError(path as Path<PinForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <>
      <DialogTitle>{t(member.hasPin ? 'changeTitle' : 'setTitle', { name })}</DialogTitle>
      <DialogDescription>{t('body')}</DialogDescription>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Field label={t('label')} hint={t('hint')} required error={message('pin', errors.pin)}>
          {(wiring) => (
            <Input
              {...wiring}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={6}
              dir="ltr"
              className="max-w-40 text-center tracking-[0.5em]"
              {...register('pin')}
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton pending={isSubmitting}>{t('save')}</SubmitButton>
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

/** Removes a member's PIN: they can no longer switch onto a shared tablet until a new one is set. */
export function RemovePinDialog({
  member,
  onClose,
  onRemoved,
}: {
  member: TeamMember | null;
  onClose: () => void;
  onRemoved: Refresh;
}) {
  return (
    <AlertDialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {member ? <RemovePinBody key={member.id} member={member} onRemoved={onRemoved} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RemovePinBody({ member, onRemoved }: { member: TeamMember; onRemoved: Refresh }) {
  const t = useTranslations('team.pin');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const removePin = useRemovePin();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const name = shownName(member);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await removePin(member.id);
    setPending(false);
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('removed', { name }), tone: 'success' });
      await onRemoved();
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('removeTitle', { name })}</AlertDialogTitle>
      <AlertDialogDescription>{t('removeBody')}</AlertDialogDescription>
      <FailureAlert failure={failure} />
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        <Button
          type="button"
          variant="danger"
          aria-disabled={pending}
          onClick={() => void confirm()}
        >
          {pending ? tCommon('working') : t('confirmRemove')}
        </Button>
      </AlertDialogFooter>
    </>
  );
}
