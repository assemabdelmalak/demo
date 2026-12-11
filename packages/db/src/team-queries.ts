import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { isUuid } from '@radd/shared';

import { type DbExecutor } from './client.js';
import { invitation, member, session, user } from './schema/auth.js';

// Team management (ADR-044): role changes, removal, withdrawing an invitation and the members a
// shared tablet may switch to. `member`, `session` and `invitation` are Better Auth's global tables
// (no RLS, ADR-022), so every query names the organisation the caller was resolved into. Writes run
// in the request's transaction so the audit entry commits with them. Better Auth's own endpoints
// for these stay disabled: its rules let a manager change another manager.

export type TeamMemberRole = (typeof member.$inferSelect)['role'];

export interface TeamMember {
  id: string;
  userId: string;
  role: TeamMemberRole;
  displayName: string | null;
  hasPin: boolean;
  pinDisabled: boolean;
}

/** A member of `organizationId` as the team rules need it. The PIN hash is never selected. */
export async function findTeamMember(
  db: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<TeamMember | undefined> {
  if (!isUuid(memberId)) return undefined;
  const [row] = await db
    .select({
      id: member.id,
      userId: member.userId,
      role: member.role,
      displayName: member.displayName,
      hasPin: sql<boolean>`${member.pinHash} is not null`,
      pinDisabled: sql<boolean>`${member.pinDisabledAt} is not null`,
    })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.id, memberId)))
    .limit(1);
  return row;
}

/**
 * Writes a member's new role and display name. `clearPin` also removes the PIN: only staff and
 * kitchen members use one (ADR-026). Undefined when the member is not in the organisation.
 */
export async function updateTeamMember(
  db: DbExecutor,
  organizationId: string,
  memberId: string,
  change: { role: TeamMemberRole; displayName: string | null; clearPin: boolean },
): Promise<TeamMember | undefined> {
  const [row] = await db
    .update(member)
    .set({
      role: change.role,
      displayName: change.displayName,
      ...(change.clearPin ? { pinHash: null, pinDisabledAt: null } : {}),
    })
    .where(and(eq(member.organizationId, organizationId), eq(member.id, memberId)))
    .returning({
      id: member.id,
      userId: member.userId,
      role: member.role,
      displayName: member.displayName,
      hasPin: sql<boolean>`${member.pinHash} is not null`,
      pinDisabled: sql<boolean>`${member.pinDisabledAt} is not null`,
    });
  return row;
}

/** Removes a member from the organisation. False when they were not in it. */
export async function deleteTeamMember(
  db: DbExecutor,
  organizationId: string,
  memberId: string,
): Promise<boolean> {
  const rows = await db
    .delete(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.id, memberId)))
    .returning({ id: member.id });
  return rows.length > 0;
}

/**
 * Ends a user's sessions in one organisation: every session whose active organisation it is, PIN
 * sessions included (a PIN session's active organisation is its device's). With `pinOnly`, only
 * the PIN sessions. Returns how many ended.
 */
export async function deleteMemberSessions(
  db: DbExecutor,
  organizationId: string,
  userId: string,
  { pinOnly = false }: { pinOnly?: boolean } = {},
): Promise<number> {
  const rows = await db
    .delete(session)
    .where(
      and(
        eq(session.userId, userId),
        eq(session.activeOrganizationId, organizationId),
        pinOnly ? eq(session.pinSession, true) : undefined,
      ),
    )
    .returning({ id: session.id });
  return rows.length;
}

export interface PendingInvitation {
  id: string;
  role: TeamMemberRole | null;
  expiresAt: Date;
}

/** An invitation of the organisation that is still pending, expired or not. */
export async function findPendingInvitation(
  db: DbExecutor,
  organizationId: string,
  invitationId: string,
): Promise<PendingInvitation | undefined> {
  if (!isUuid(invitationId)) return undefined;
  const [row] = await db
    .select({ id: invitation.id, role: invitation.role, expiresAt: invitation.expiresAt })
    .from(invitation)
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.id, invitationId),
        eq(invitation.status, 'pending'),
      ),
    )
    .limit(1);
  return row;
}

/**
 * Withdraws a pending invitation: the same `canceled` status Better Auth's own cancel writes, so
 * its accept endpoint refuses the link. False when it was no longer pending.
 */
export async function cancelInvitation(
  db: DbExecutor,
  organizationId: string,
  invitationId: string,
): Promise<boolean> {
  const rows = await db
    .update(invitation)
    .set({ status: 'canceled' })
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.id, invitationId),
        eq(invitation.status, 'pending'),
      ),
    )
    .returning({ id: invitation.id });
  return rows.length > 0;
}

export interface DeviceMember {
  id: string;
  name: string;
  role: TeamMemberRole;
  pinDisabled: boolean;
}

/**
 * The staff and kitchen members of the organisation who have a PIN, by the name staff screens
 * show (the display name, else the account name), in alphabetical order. No email, no user ID.
 */
export async function listDeviceMembers(
  db: DbExecutor,
  organizationId: string,
): Promise<DeviceMember[]> {
  const name = sql<string>`coalesce(${member.displayName}, ${user.name})`;
  return db
    .select({
      id: member.id,
      name,
      role: member.role,
      pinDisabled: sql<boolean>`${member.pinDisabledAt} is not null`,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(member.organizationId, organizationId),
        inArray(member.role, ['staff', 'kitchen']),
        isNotNull(member.pinHash),
      ),
    )
    .orderBy(asc(name), asc(member.id))
    .limit(200);
}
