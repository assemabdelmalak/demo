import { dinerParticipantHandshakeSchema, type RealtimeRefusal } from '@radd/shared';

import { readDinerDevice } from '../public/diner-device-cookie';
import { type ParticipantClaims, verifyParticipantToken } from '../sessions/participant-token';
import { type DinerHandshakeRequest } from './diner-handshake';

/** Where the person behind a token stands now, read in the token's organisation. */
export type ParticipantStanding = 'active' | 'pending' | 'not_active' | 'closed';

export interface ParticipantHandshakeChecks {
  /** The diner site's origin: the only browser origin allowed. */
  dinerOrigin: string;
  deviceCookieSecret: string;
  participantTokenSecret: string;
  /** False when the device opened too many connections lately (shared with the public shape). */
  allowDevice(deviceId: string): Promise<boolean>;
  /** The person's standing; throws when it cannot be read. */
  standing(claims: ParticipantClaims): Promise<ParticipantStanding>;
  now?: () => number;
}

export type ParticipantHandshakeResult =
  { ok: true; claims: ParticipantClaims } | { ok: false; refusal: RealtimeRefusal };

const STANDING_REFUSALS: Record<Exclude<ParticipantStanding, 'active'>, RealtimeRefusal> = {
  pending: 'PARTICIPANT_PENDING',
  not_active: 'PARTICIPANT_NOT_ACTIVE',
  closed: 'SESSION_CLOSED',
};

/**
 * The `/diner` namespace's participant handshake (ADR-060), cheapest check first:
 * 1. A browser must be on the diner site (no `Origin`: the cookie must still be genuine).
 * 2. A genuine `rm_dev` cookie.
 * 3. Exactly `{ token }`.
 * 4. The token is genuine, unexpired and was given to this same device: a token copied to another
 *    phone is refused, as on the REST routes (ADR-059).
 * 5. At most 30 connections per device per minute, counted with the public shape.
 * 6. The person is still at the table and the session is live. Someone still waiting for the
 *    host's yes is refused (`PARTICIPANT_PENDING`): they must not hear the table before they are
 *    let in, so their phone asks `GET …/participants/me` until then and connects afterwards.
 */
export async function checkParticipantHandshake(
  request: DinerHandshakeRequest,
  checks: ParticipantHandshakeChecks,
): Promise<ParticipantHandshakeResult> {
  if (request.origin !== undefined && request.origin !== checks.dinerOrigin) {
    return { ok: false, refusal: 'ORIGIN_NOT_ALLOWED' };
  }
  const deviceId = readDinerDevice(request.cookie, checks.deviceCookieSecret);
  if (!deviceId) return { ok: false, refusal: 'DEVICE_REQUIRED' };
  const parsed = dinerParticipantHandshakeSchema.safeParse(request.auth);
  if (!parsed.success) return { ok: false, refusal: 'HANDSHAKE_INVALID' };
  const claims = verifyParticipantToken(
    parsed.data.token,
    checks.participantTokenSecret,
    checks.now?.(),
  );
  if (claims?.dev !== deviceId) return { ok: false, refusal: 'PARTICIPANT_TOKEN_REQUIRED' };
  if (!(await checks.allowDevice(deviceId))) return { ok: false, refusal: 'RATE_LIMITED' };
  let standing: ParticipantStanding;
  try {
    standing = await checks.standing(claims);
  } catch {
    return { ok: false, refusal: 'UNAVAILABLE' };
  }
  if (standing !== 'active') return { ok: false, refusal: STANDING_REFUSALS[standing] };
  return { ok: true, claims };
}
