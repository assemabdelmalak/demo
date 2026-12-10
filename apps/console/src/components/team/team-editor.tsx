'use client';

import { MoreVertical, Plus, TabletSmartphone } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

import {
  Alert,
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useToast,
} from '@radd/ui';

import { RegisterDeviceDialog, RevokeDeviceDialog } from './device-dialogs';
import {
  EditMemberDialog,
  InviteDialog,
  PinDialog,
  RemoveMemberDialog,
  RemovePinDialog,
  WithdrawInvitationDialog,
} from './member-dialogs';
import { useRememberedDevice } from './use-remembered-device';
import {
  useDevicesReload,
  useInvitationsReload,
  useInvite,
  useMembersReload,
} from './use-team-api';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { failureMessage, type Result } from '@/lib/auth-errors';
import { formatDateTime } from '@/lib/numbers';
import {
  applyMemberChange,
  canManageDevices,
  canWithdraw,
  invitableRoles,
  type MemberChange,
  memberAbilities,
  type PendingInvitation,
  pendingInvitations,
  pinState,
  sortDevices,
  sortMembers,
  type StaffDevice,
  SWITCH_PATH,
  type TeamCaller,
  type TeamMember,
} from '@/lib/team';

type Invitations =
  { state: 'loading' } | { state: 'failed' } | { state: 'ready'; items: PendingInvitation[] };

/**
 * The team page (P2-T11.b, ADR-044): members, open invitations and the restaurant's shared
 * tablets. Each change is saved at once; the API's answer, or a reload, is what it shows next.
 * Only what the caller may do is offered (`can`); the API checks it again.
 */
export function TeamEditor({
  restaurantId,
  timeZone,
  caller,
  initialMembers,
  initialDevices,
}: {
  restaurantId: string;
  timeZone: string;
  caller: TeamCaller;
  initialMembers: TeamMember[];
  /** Null when the caller may not manage tablets. */
  initialDevices: StaffDevice[] | null;
}) {
  const t = useTranslations('team');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const reloadMembers = useMembersReload();
  const reloadInvitations = useInvitationsReload();
  const reloadDevices = useDevicesReload(restaurantId);
  const invite = useInvite();
  const remembered = useRememberedDevice();

  const [members, setMembers] = useState(initialMembers);
  const [invitations, setInvitations] = useState<Invitations>({ state: 'loading' });
  const [devices, setDevices] = useState(initialDevices);

  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [settingPin, setSettingPin] = useState<TeamMember | null>(null);
  const [removingPin, setRemovingPin] = useState<TeamMember | null>(null);
  const [withdrawing, setWithdrawing] = useState<PendingInvitation | null>(null);
  const [registering, setRegistering] = useState(false);
  const [revoking, setRevoking] = useState<StaffDevice | null>(null);

  const roles = useMemo(() => invitableRoles(caller), [caller]);
  const sorted = useMemo(() => sortMembers(members, locale), [members, locale]);

  /** Shows what failed to load; a signed-out answer goes to sign-in instead. */
  const reported = useCallback(
    <T,>(result: Result<T>): T | null => {
      if (result.ok) return result.data;
      if (!signedOut(result.failure)) {
        const { key, values } = failureMessage(result.failure);
        toast({ title: tErrors(key, values), tone: 'danger' });
      }
      return null;
    },
    [signedOut, tErrors, toast],
  );

  const refreshMembers = useCallback(async () => {
    const data = reported(await reloadMembers());
    if (data) setMembers(data);
  }, [reloadMembers, reported]);

  const refreshInvitations = useCallback(async () => {
    const result = await reloadInvitations();
    if (result.ok)
      setInvitations({ state: 'ready', items: pendingInvitations(result.data, new Date()) });
    else if (!signedOut(result.failure)) setInvitations({ state: 'failed' });
  }, [reloadInvitations, signedOut]);

  const refreshDevices = useCallback(async () => {
    const data = reported(await reloadDevices());
    if (data) setDevices(data);
  }, [reloadDevices, reported]);

  // Better Auth's read runs in the browser, with the session cookie of the API's site.
  useEffect(() => {
    let current = true;
    void reloadInvitations().then((result) => {
      if (!current) return;
      setInvitations(
        result.ok
          ? { state: 'ready', items: pendingInvitations(result.data, new Date()) }
          : { state: 'failed' },
      );
    });
    return () => {
      current = false;
    };
  }, [reloadInvitations]);

  const sendAgain = async (invitation: PendingInvitation) => {
    const result = await invite({ email: invitation.email, role: invitation.role });
    if (result.ok) {
      toast({ title: t('invite.sent', { email: invitation.email }), tone: 'success' });
      await refreshInvitations();
      return;
    }
    reported(result);
  };

  const editingRoles = editing ? memberAbilities(caller, editing).roles : [];

  return (
    <>
      <MembersSection
        members={sorted}
        caller={caller}
        canInvite={roles.length > 0}
        onInvite={() => {
          setInviting(true);
        }}
        onEdit={setEditing}
        onRemove={setRemoving}
        onSetPin={setSettingPin}
        onRemovePin={setRemovingPin}
      />

      <InvitationsSection
        invitations={invitations}
        caller={caller}
        timeZone={timeZone}
        onRetry={() => void refreshInvitations()}
        onSendAgain={(invitation) => void sendAgain(invitation)}
        onWithdraw={setWithdrawing}
      />

      {devices !== null && canManageDevices(caller) ? (
        <DevicesSection
          devices={devices}
          thisBrowser={remembered.device?.id ?? null}
          timeZone={timeZone}
          onRegister={() => {
            setRegistering(true);
          }}
          onRevoke={setRevoking}
        />
      ) : null}

      <InviteDialog
        open={inviting}
        roles={roles}
        onClose={() => {
          setInviting(false);
        }}
        onInvited={async () => {
          setInviting(false);
          await refreshInvitations();
        }}
      />
      <WithdrawInvitationDialog
        invitation={withdrawing}
        onClose={() => {
          setWithdrawing(null);
        }}
        onWithdrawn={async () => {
          setWithdrawing(null);
          await refreshInvitations();
        }}
      />
      <EditMemberDialog
        member={editing}
        roles={editingRoles}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={(id: string, change: MemberChange) => {
          setEditing(null);
          setMembers((current) => applyMemberChange(current, id, change));
        }}
        onGone={async () => {
          setEditing(null);
          await refreshMembers();
        }}
      />
      <RemoveMemberDialog
        member={removing}
        onClose={() => {
          setRemoving(null);
        }}
        onRemoved={async () => {
          setRemoving(null);
          await refreshMembers();
        }}
      />
      <PinDialog
        member={settingPin}
        onClose={() => {
          setSettingPin(null);
        }}
        onSaved={async () => {
          setSettingPin(null);
          await refreshMembers();
        }}
      />
      <RemovePinDialog
        member={removingPin}
        onClose={() => {
          setRemovingPin(null);
        }}
        onRemoved={async () => {
          setRemovingPin(null);
          await refreshMembers();
        }}
      />
      <RegisterDeviceDialog
        open={registering}
        restaurantId={restaurantId}
        onClose={() => {
          setRegistering(false);
        }}
        onRegistered={async () => {
          setRegistering(false);
          await refreshDevices();
        }}
      />
      <RevokeDeviceDialog
        device={revoking}
        onClose={() => {
          setRevoking(null);
        }}
        onRevoked={async () => {
          setRevoking(null);
          await refreshDevices();
        }}
      />
    </>
  );
}

function SectionCard({
  id,
  title,
  description,
  action,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-sheet border border-border bg-card p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id={id} className="text-dish font-semibold">
            {title}
          </h2>
          {description ? <p className="text-small text-muted">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

// ── Members ─────────────────────────────────────────────────────────────────────────────────

function MembersSection({
  members,
  caller,
  canInvite,
  onInvite,
  onEdit,
  onRemove,
  onSetPin,
  onRemovePin,
}: {
  members: TeamMember[];
  caller: TeamCaller;
  canInvite: boolean;
  onInvite: () => void;
  onEdit: (member: TeamMember) => void;
  onRemove: (member: TeamMember) => void;
  onSetPin: (member: TeamMember) => void;
  onRemovePin: (member: TeamMember) => void;
}) {
  const t = useTranslations('team');
  return (
    <SectionCard
      id="team-members"
      title={t('members.title')}
      description={t('members.count', { count: members.length })}
      action={
        canInvite ? (
          <Button type="button" onClick={onInvite}>
            <Plus aria-hidden="true" />
            {t('members.invite')}
          </Button>
        ) : undefined
      }
    >
      <ul className="flex flex-col divide-y divide-line">
        {members.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            caller={caller}
            onEdit={onEdit}
            onRemove={onRemove}
            onSetPin={onSetPin}
            onRemovePin={onRemovePin}
          />
        ))}
      </ul>
    </SectionCard>
  );
}

function MemberRow({
  member,
  caller,
  onEdit,
  onRemove,
  onSetPin,
  onRemovePin,
}: {
  member: TeamMember;
  caller: TeamCaller;
  onEdit: (member: TeamMember) => void;
  onRemove: (member: TeamMember) => void;
  onSetPin: (member: TeamMember) => void;
  onRemovePin: (member: TeamMember) => void;
}) {
  const t = useTranslations('team.members');
  const tRoles = useTranslations('roleBadge');
  const abilities = memberAbilities(caller, member);
  const pin = pinState(member);
  const isYou = member.userId === caller.userId;
  const anything = abilities.edit || abilities.remove || abilities.pin;
  return (
    <li data-testid="team-member" className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      {/* Initials only: a profile picture is never shown (ADR-044, review item L2). */}
      <Avatar name={member.name} aria-hidden="true" role={undefined} aria-label={undefined} />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="truncate font-semibold">
          <bdi>{member.name}</bdi>
          {isYou ? <span className="font-normal text-muted"> {t('you')}</span> : null}
        </p>
        <p className="truncate text-caption text-muted">
          <bdi>{member.email}</bdi>
        </p>
        <p className="flex flex-wrap gap-x-2 text-caption">
          <span className="font-semibold">{tRoles(member.role)}</span>
          {member.displayName ? (
            <span className="text-muted">
              {t.rich('shownAs', {
                name: member.displayName,
                bdi: (chunks) => <bdi>{chunks}</bdi>,
              })}
            </span>
          ) : null}
          {pin === 'notUsed' ? null : (
            <span className={pin === 'disabled' ? 'font-semibold text-danger-text' : 'text-muted'}>
              {t(`pin.${pin}`)}
            </span>
          )}
        </p>
      </div>
      {anything ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('actions', { name: member.name })}
            >
              <MoreVertical aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {abilities.edit ? (
              <DropdownMenuItem
                onSelect={() => {
                  onEdit(member);
                }}
              >
                {t('edit')}
              </DropdownMenuItem>
            ) : null}
            {abilities.pin ? (
              <DropdownMenuItem
                onSelect={() => {
                  onSetPin(member);
                }}
              >
                {t(member.hasPin ? 'changePin' : 'setPin')}
              </DropdownMenuItem>
            ) : null}
            {abilities.pin && member.hasPin ? (
              <DropdownMenuItem
                onSelect={() => {
                  onRemovePin(member);
                }}
              >
                {t('removePin')}
              </DropdownMenuItem>
            ) : null}
            {abilities.remove ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-danger-text"
                  onSelect={() => {
                    onRemove(member);
                  }}
                >
                  {t('remove')}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}

// ── Invitations ─────────────────────────────────────────────────────────────────────────────

function InvitationsSection({
  invitations,
  caller,
  timeZone,
  onRetry,
  onSendAgain,
  onWithdraw,
}: {
  invitations: Invitations;
  caller: TeamCaller;
  timeZone: string;
  onRetry: () => void;
  onSendAgain: (invitation: PendingInvitation) => void;
  onWithdraw: (invitation: PendingInvitation) => void;
}) {
  const t = useTranslations('team.invitations');
  const tRoles = useTranslations('roleBadge');
  const locale = useLocale();
  return (
    <SectionCard id="team-invitations" title={t('title')} description={t('hint')}>
      {invitations.state === 'loading' ? (
        <p className="text-small text-muted" role="status">
          {t('loading')}
        </p>
      ) : invitations.state === 'failed' ? (
        <Alert tone="danger">
          <span className="flex flex-wrap items-center gap-2">
            {t('failed')}
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              {t('retry')}
            </Button>
          </span>
        </Alert>
      ) : invitations.items.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {invitations.items.map((invitation) => (
            <li
              key={invitation.id}
              data-testid="team-invitation"
              className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="truncate font-semibold">
                  <bdi>{invitation.email}</bdi>
                </p>
                <p className="flex flex-wrap gap-x-2 text-caption text-muted">
                  <span>{tRoles(invitation.role)}</span>
                  <span>
                    {t('expires', {
                      date: formatDateTime(invitation.expiresAt, locale, timeZone),
                    })}
                  </span>
                </p>
              </div>
              {canWithdraw(caller, invitation) ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('actions', { email: invitation.email })}
                    >
                      <MoreVertical aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        onSendAgain(invitation);
                      }}
                    >
                      {t('sendAgain')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-danger-text"
                      onSelect={() => {
                        onWithdraw(invitation);
                      }}
                    >
                      {t('withdraw')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

// ── Shared tablets ──────────────────────────────────────────────────────────────────────────

function DevicesSection({
  devices,
  thisBrowser,
  timeZone,
  onRegister,
  onRevoke,
}: {
  devices: StaffDevice[];
  thisBrowser: string | null;
  timeZone: string;
  onRegister: () => void;
  onRevoke: (device: StaffDevice) => void;
}) {
  const t = useTranslations('team.devices');
  const locale = useLocale();
  const sorted = sortDevices(devices);
  const current = devices.find((device) => device.id === thisBrowser && device.revokedAt === null);
  return (
    <SectionCard
      id="team-devices"
      title={t('title')}
      description={t('hint')}
      action={
        <Button type="button" variant={current ? 'secondary' : 'primary'} onClick={onRegister}>
          <TabletSmartphone aria-hidden="true" />
          {t('registerThis')}
        </Button>
      }
    >
      {current ? (
        <Alert tone="info">
          <span className="flex flex-wrap items-center gap-2">
            {t.rich('thisIs', { name: current.name, bdi: (chunks) => <bdi>{chunks}</bdi> })}
            <Link href={SWITCH_PATH} className="font-semibold underline">
              {t('openSwitch')}
            </Link>
          </span>
        </Alert>
      ) : null}
      {sorted.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {sorted.map((device) => (
            <li
              key={device.id}
              data-testid="team-device"
              className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="truncate font-semibold">
                  <bdi>{device.name}</bdi>
                  {device.id === thisBrowser && device.revokedAt === null ? (
                    <span className="font-normal text-muted"> {t('thisBrowser')}</span>
                  ) : null}
                </p>
                <p className="text-caption text-muted">
                  {device.revokedAt
                    ? t('revokedOn', { date: formatDateTime(device.revokedAt, locale, timeZone) })
                    : device.lastSeenAt
                      ? t('lastUsed', { date: formatDateTime(device.lastSeenAt, locale, timeZone) })
                      : t('neverUsed')}
                </p>
              </div>
              {device.revokedAt === null ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-danger-text"
                  aria-label={t('revokeLabel', { name: device.name })}
                  onClick={() => {
                    onRevoke(device);
                  }}
                >
                  {t('revoke')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
