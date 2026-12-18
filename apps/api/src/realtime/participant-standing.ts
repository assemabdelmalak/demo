import {
  type DbHandle,
  findSessionParticipant,
  findTableSession,
  isLiveSession,
  withTenant,
} from '@radd/db';

import { type ParticipantClaims } from '../sessions/participant-token';
import { type ParticipantStanding } from './participant-handshake';

/**
 * Where a token's holder stands now (ADR-060), read in the token's organisation the way the REST
 * routes read it: the session must be in the token's restaurant, the participant must still be on
 * the device the token was given to. A session that has ended answers `closed` before anything
 * about the person.
 */
export async function readParticipantStanding(
  handle: DbHandle,
  claims: ParticipantClaims,
): Promise<ParticipantStanding> {
  return withTenant(handle.db, claims.oid, async (tx) => {
    const session = await findTableSession(tx, claims.sid);
    if (session?.restaurantId !== claims.rid) return 'not_active';
    if (!isLiveSession(session)) return 'closed';
    const me = await findSessionParticipant(tx, session.id, claims.pid);
    if (me?.deviceId !== claims.dev) return 'not_active';
    if (me.status === 'pending_approval') return 'pending';
    return me.status === 'active' ? 'active' : 'not_active';
  });
}
