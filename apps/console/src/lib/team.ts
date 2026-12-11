import { z } from 'zod';

import { type components } from '@radd/api-client';
import {
  createInvitationSchema,
  type CreateInvitationInput,
  createStaffDeviceSchema,
  type CreateStaffDeviceInput,
  INVITABLE_ROLES,
  type InvitableRole,
  type MemberRole,
  setMemberPinSchema,
  type SetMemberPinInput,
  displayNameSchema,
  MEMBER_ROLES,
  type UpdateMemberInput,
} from '@radd/shared';
import { can, type MemberActor } from '@radd/shared/permissions';

import { inputResolver } from './form-resolver';
import { westernDigits } from './numbers';

/**
 * The team page and the tablet's switch page (P2-T11.b, ADR-044): who may do what to whom, what
 * the forms hold and send, the invitations still open, the browser's remembered tablet and what
 * a refused PIN switch means. Pure, so the rules are unit-tested without a browser; the shared
 * schemas and `can` decide exactly as the API will.
 */

export type TeamMember = components['schemas']['MemberListDto']['items'][number];
export type MemberChange = components['schemas']['MemberChangeDto'];
export type StaffDevice = components['schemas']['StaffDeviceDto'];
export type DeviceMembers = components['schemas']['DeviceMembersDto'];
export type DeviceMember = DeviceMembers['members'][number];

/** The signed-in owner or manager looking at the team page. */
export interface TeamCaller {
  userId: string;
  organizationId: string;
  role: MemberRole;
}

function actorOf(caller: TeamCaller): MemberActor {
  return {
    kind: 'member',
    userId: caller.userId,
    organizationId: caller.organizationId,
    role: caller.role,
    pinSession: false,
  };
}

// ── Members ─────────────────────────────────────────────────────────────────────────────────

/** The name staff screens show: the display name if one is set, else the account name. */
export function shownName(member: Pick<TeamMember, 'name' | 'displayName'>): string {
  return member.displayName ?? member.name;
}

/** Owners first, then managers, staff and kitchen; by name within a role. */
const ROLE_ORDER: Readonly<Record<MemberRole, number>> = {
  owner: 0,
  manager: 1,
  staff: 2,
  kitchen: 3,
};

export function sortMembers(members: readonly TeamMember[], locale: string): TeamMember[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base' });
  return [...members].sort(
    (a, b) =>
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || collator.compare(shownName(a), shownName(b)),
  );
}

/** Only staff and kitchen members use a PIN on a shared tablet (ADR-026). */
export function usesPin(role: MemberRole): boolean {
  return role === 'staff' || role === 'kitchen';
}

export type PinState = 'notUsed' | 'none' | 'set' | 'disabled';

export function pinState(member: Pick<TeamMember, 'role' | 'hasPin' | 'pinDisabled'>): PinState {
  if (!usesPin(member.role)) return 'notUsed';
  if (member.pinDisabled) return 'disabled';
  return member.hasPin ? 'set' : 'none';
}

export interface MemberAbilities {
  /** Change the role or the name on staff screens. */
  edit: boolean;
  remove: boolean;
  /** Set, change or remove the PIN. */
  pin: boolean;
  /** The roles the caller may move this member to, the current one included. */
  roles: MemberRole[];
}

const NOTHING: MemberAbilities = { edit: false, remove: false, pin: false, roles: [] };

/**
 * What the caller may do to a member, so the page shows only that (the API checks it again):
 * owners manage managers, staff and kitchen; managers manage staff and kitchen; nobody changes an
 * owner or themselves.
 */
export function memberAbilities(caller: TeamCaller, member: TeamMember): MemberAbilities {
  if (member.userId === caller.userId || member.role === 'owner') return NOTHING;
  const actor = actorOf(caller);
  const targetRole = member.role;
  const edit = can(actor, 'team.member.update', { targetRole });
  if (!edit) return NOTHING;
  const roles = INVITABLE_ROLES.filter(
    (newRole) => newRole === targetRole || can(actor, 'team.role.change', { targetRole, newRole }),
  );
  return {
    edit,
    remove: can(actor, 'team.remove', { targetRole }),
    pin: can(actor, 'team.pin.set', { targetRole }),
    roles,
  };
}

/** The roles the caller may invite: the owner any of the three, a manager staff and kitchen. */
export function invitableRoles(caller: TeamCaller): InvitableRole[] {
  const actor = actorOf(caller);
  return INVITABLE_ROLES.filter((role) =>
    can(actor, role === 'manager' ? 'team.invite.manager' : 'team.invite.staff'),
  );
}

export function canManageDevices(caller: TeamCaller): boolean {
  return can(actorOf(caller), 'devices.manage');
}

/** The members list with one member's saved change applied. */
export function applyMemberChange(
  members: readonly TeamMember[],
  id: string,
  change: MemberChange,
): TeamMember[] {
  return members.map((member) => (member.id === id ? { ...member, ...change } : member));
}

// ── Invitations ─────────────────────────────────────────────────────────────────────────────

/** An invitation as Better Auth's `organization/list-invitations` answers (dates as text or Date). */
export interface RawInvitation {
  id: string;
  email: string;
  role: string | null;
  status: string;
  expiresAt: string | Date;
  createdAt?: string | Date | null;
}

export interface PendingInvitation {
  id: string;
  email: string;
  role: InvitableRole;
  expiresAt: string;
}

function isInvitableRole(role: string | null): role is InvitableRole {
  return (INVITABLE_ROLES as readonly string[]).includes(role ?? '');
}

/**
 * The invitations still waiting for an answer: pending, not expired, with one of our roles, the
 * newest expiry first (the most recently sent). Accepted, declined, withdrawn and expired ones
 * are not shown.
 */
export function pendingInvitations(
  invitations: readonly RawInvitation[],
  now: Date,
): PendingInvitation[] {
  return invitations
    .flatMap((invitation) => {
      const expires = new Date(invitation.expiresAt);
      if (invitation.status !== 'pending' || Number.isNaN(expires.getTime())) return [];
      if (expires.getTime() <= now.getTime() || !isInvitableRole(invitation.role)) return [];
      return [
        {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          expiresAt: expires.toISOString(),
        },
      ];
    })
    .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt));
}

/** Whether the caller may withdraw (or send again) an invitation: the same rule as inviting. */
export function canWithdraw(caller: TeamCaller, invitation: Pick<PendingInvitation, 'role'>) {
  return invitableRoles(caller).includes(invitation.role);
}

// ── Forms ───────────────────────────────────────────────────────────────────────────────────

export interface InviteForm {
  email: string;
  role: InvitableRole;
}

export const inviteResolver = inputResolver<InviteForm, CreateInvitationInput>(
  createInvitationSchema,
  (form) => ({ email: form.email, role: form.role }),
);

export interface MemberForm {
  role: MemberRole;
  displayName: string;
}

export function memberToForm(member: TeamMember): MemberForm {
  return { role: member.role, displayName: member.displayName ?? '' };
}

/**
 * Only what changed is sent: the role if it moved, the name if it differs (none clears it). Null
 * when nothing changed, so the dialog can close without a save.
 */
export function memberInput(
  member: TeamMember,
  checked: { role: MemberRole; displayName: string | null },
): UpdateMemberInput | null {
  const input: { role?: InvitableRole; displayName?: string | null } = {};
  if (checked.role !== member.role && isInvitableRole(checked.role)) input.role = checked.role;
  if (checked.displayName !== member.displayName) input.displayName = checked.displayName;
  return input.role === undefined && input.displayName === undefined ? null : input;
}

/** The member form as checked: a role and the name on staff screens, an empty one as none. */
const memberFormSchema = z.strictObject({
  role: z.enum(MEMBER_ROLES),
  displayName: displayNameSchema.max(60).nullable(),
});
export type MemberFormOutput = z.infer<typeof memberFormSchema>;

/**
 * Checks the name with the shared rule (60 characters, one line). Whether anything changed, and
 * so what is sent, is `memberInput`'s answer at submit.
 */
export const memberResolver = inputResolver<MemberForm, MemberFormOutput>(
  memberFormSchema,
  (form) => ({
    role: form.role,
    displayName: form.displayName.trim() === '' ? null : form.displayName,
  }),
);

export interface PinForm {
  pin: string;
}

export const pinResolver = inputResolver<PinForm, SetMemberPinInput>(
  setMemberPinSchema,
  (form) => ({
    pin: westernDigits(form.pin.trim()),
  }),
);

export interface DeviceForm {
  name: string;
}

export const deviceResolver = inputResolver<DeviceForm, CreateStaffDeviceInput>(
  createStaffDeviceSchema,
  (form) => ({ name: form.name }),
);

// ── The remembered tablet ───────────────────────────────────────────────────────────────────

/**
 * The browser's own record of the tablet it was registered as. The device token itself is in an
 * HttpOnly cookie of the API host, which no page can read; this only says which device ID to ask
 * about. Anything malformed counts as nothing remembered.
 */
export const REMEMBERED_DEVICE_KEY = 'radd.staffDevice';

export interface RememberedDevice {
  id: string;
  name: string;
  restaurantId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRememberedDevice(value: string | null): RememberedDevice | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const { id, name, restaurantId } = parsed as Record<string, unknown>;
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  if (typeof restaurantId !== 'string' || !UUID.test(restaurantId)) return null;
  return { id, name: typeof name === 'string' ? name.slice(0, 60) : '', restaurantId };
}

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function store(): KeyValueStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Storage switched off: the page then works without remembering.
    return null;
  }
}

export function readRememberedDevice(
  storage: KeyValueStore | null = store(),
): RememberedDevice | null {
  try {
    return parseRememberedDevice(storage?.getItem(REMEMBERED_DEVICE_KEY) ?? null);
  } catch {
    return null;
  }
}

export function rememberDevice(
  device: RememberedDevice,
  storage: KeyValueStore | null = store(),
): void {
  try {
    storage?.setItem(
      REMEMBERED_DEVICE_KEY,
      JSON.stringify({ id: device.id, name: device.name, restaurantId: device.restaurantId }),
    );
  } catch {
    // Full or switched off: the switch page will say the tablet is not set up.
  }
}

export function forgetDevice(storage: KeyValueStore | null = store()): void {
  try {
    storage?.removeItem(REMEMBERED_DEVICE_KEY);
  } catch {
    // Nothing to do.
  }
}

/** Revoked devices last; otherwise the newest first. */
export function sortDevices(devices: readonly StaffDevice[]): StaffDevice[] {
  return [...devices].sort(
    (a, b) =>
      Number(a.revokedAt !== null) - Number(b.revokedAt !== null) ||
      b.createdAt.localeCompare(a.createdAt),
  );
}

// ── The PIN switch ──────────────────────────────────────────────────────────────────────────

/**
 * Why the switch page could not go on, from the API's answer (ADR-026, ADR-044):
 * - `refused`: wrong PIN, or (when listing) this browser is not the tablet it claims to be;
 * - `locked`: too many wrong PINs for now, or for good (`pinDisabled`) until a manager resets it;
 * - `slowDown`: too many tries from this tablet;
 * - `revoked`: a manager removed this tablet;
 * - `unavailable`: the API cannot check PINs right now;
 * - `network` and `other` as usual.
 */
export type SwitchProblem =
  | { kind: 'refused' }
  | { kind: 'locked'; retryAfterSeconds: number | null; pinDisabled: boolean }
  | { kind: 'slowDown'; retryAfterSeconds: number | null }
  | { kind: 'revoked' }
  | { kind: 'unavailable' }
  | { kind: 'network' }
  | { kind: 'other' };

function positiveSeconds(value: unknown): number | null {
  const seconds = typeof value === 'string' ? Number(value) : value;
  return typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds > 0
    ? seconds
    : null;
}

export function switchProblem(
  status: number | null,
  problem: unknown,
  retryAfterHeader: string | null = null,
): SwitchProblem {
  if (status === null) return { kind: 'network' };
  const body =
    problem !== null && typeof problem === 'object' ? (problem as Record<string, unknown>) : {};
  const code = body.code;
  const retryAfter = positiveSeconds(body.retryAfter) ?? positiveSeconds(retryAfterHeader);
  if (code === 'DEVICE_REVOKED') return { kind: 'revoked' };
  if (code === 'PIN_LOCKED') {
    return {
      kind: 'locked',
      retryAfterSeconds: retryAfter,
      pinDisabled: body.pinDisabled === true,
    };
  }
  if (status === 429) return { kind: 'slowDown', retryAfterSeconds: retryAfter };
  if (status === 403) return { kind: 'refused' };
  if (status >= 500) return { kind: 'unavailable' };
  return { kind: 'other' };
}

/** A wait in whole minutes, at least one, for messages that would read oddly in seconds. */
export function minutesFrom(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

/** Where a member lands after switching: the staff floor or the kitchen display. */
export function switchDestination(role: MemberRole): string {
  return role === 'kitchen' ? '/kitchen' : '/floor';
}

export const SWITCH_PATH = '/switch';
