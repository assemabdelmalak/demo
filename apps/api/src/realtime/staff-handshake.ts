import {
  holdsPermission,
  type MemberActor,
  type MemberRole,
  type RealtimeRefusal,
  staffHandshakeSchema,
} from '@radd/shared';

import { type AuthSession } from '../auth/auth-session';

/** Connections one member may open in a minute: a few screens reconnecting, not 30. */
export const STAFF_SOCKET_LIMIT = { ttlMs: 60_000, limit: 30 } as const;

/** The staff rooms a member may hear; `imports` is the organisation's, the others the restaurant's. */
export type StaffRoomKind = 'staff' | 'kitchen' | 'imports';

export interface StaffHandshakeRequest {
  origin: string | undefined;
  auth: unknown;
}

export interface StaffMembership {
  organizationId: string;
  role: MemberRole;
}

export interface StaffHandshakeChecks {
  /** The console's origin: the only browser origin allowed. */
  consoleOrigin: string;
  /** Who is signed in, from the request's cookies; throws when it cannot be read. */
  session(): Promise<AuthSession | undefined>;
  /** False when the member opened too many connections lately (the limiter fails open). */
  allowUser(userId: string): Promise<boolean>;
  /** The member's role in the restaurant's organisation, if any; throws when it cannot be read. */
  membership(restaurantId: string, session: AuthSession): Promise<StaffMembership | undefined>;
}

export type StaffHandshakeResult =
  | {
      ok: true;
      session: AuthSession;
      restaurantId: string;
      membership: StaffMembership;
      rooms: StaffRoomKind[];
    }
  | { ok: false; refusal: RealtimeRefusal };

/**
 * The rooms a role hears: the floor's staff room with `session.read`, the kitchen room with
 * `kitchen.read`, menu imports with `import.run` (P6-T02.b). A PIN session keeps its role's floor
 * and kitchen actions (ADR-026).
 */
export function staffRoomsFor(actor: MemberActor): StaffRoomKind[] {
  const rooms: StaffRoomKind[] = [];
  if (holdsPermission(actor, 'session.read')) rooms.push('staff');
  if (holdsPermission(actor, 'kitchen.read')) rooms.push('kitchen');
  if (holdsPermission(actor, 'import.run')) rooms.push('imports');
  return rooms;
}

/**
 * The `/staff` namespace's handshake (ADR-060), cheapest check first:
 * 1. A browser must be on the console (no `Origin`: a non-browser client, or the console's relay of
 *    a same-origin poll, still needs the cookies below).
 * 2. Exactly `{ restaurantId }`.
 * 3. A signed-in member, read the way every HTTP route reads it (`resolveAuthSession`): a shared
 *    tablet's PIN session counts only with its device's cookie, so a tablet connects through the
 *    console's address, where that cookie lives (ADR-026 amendment).
 * 4. At most 30 connections per member per minute.
 * 5. A member of the restaurant's organisation (a PIN session: only its device's organisation);
 *    anyone else gets the same `RESTAURANT_NOT_FOUND` as for a restaurant that does not exist.
 * 6. A role that sees the floor or the kitchen (`FORBIDDEN` otherwise).
 */
export async function checkStaffHandshake(
  request: StaffHandshakeRequest,
  checks: StaffHandshakeChecks,
): Promise<StaffHandshakeResult> {
  if (request.origin !== undefined && request.origin !== checks.consoleOrigin) {
    return { ok: false, refusal: 'ORIGIN_NOT_ALLOWED' };
  }
  const parsed = staffHandshakeSchema.safeParse(request.auth);
  if (!parsed.success) return { ok: false, refusal: 'HANDSHAKE_INVALID' };
  const { restaurantId } = parsed.data;

  let session: AuthSession | undefined;
  try {
    session = await checks.session();
  } catch {
    return { ok: false, refusal: 'UNAVAILABLE' };
  }
  if (!session) return { ok: false, refusal: 'UNAUTHENTICATED' };
  if (!(await checks.allowUser(session.userId))) return { ok: false, refusal: 'RATE_LIMITED' };

  let membership: StaffMembership | undefined;
  try {
    membership = await checks.membership(restaurantId, session);
  } catch {
    return { ok: false, refusal: 'UNAVAILABLE' };
  }
  if (!membership) return { ok: false, refusal: 'RESTAURANT_NOT_FOUND' };

  const rooms = staffRoomsFor({
    kind: 'member',
    userId: session.userId,
    organizationId: membership.organizationId,
    role: membership.role,
    pinSession: session.pinSession,
  });
  if (rooms.length === 0) return { ok: false, refusal: 'FORBIDDEN' };
  return { ok: true, session, restaurantId, membership, rooms };
}
