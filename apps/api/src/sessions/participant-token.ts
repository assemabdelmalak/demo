import { createHmac, timingSafeEqual } from 'node:crypto';

import { isUuid, PARTICIPANT_TOKEN_TTL_SECONDS } from '@radd/shared';

import { type DinerDeviceCookieSpec } from '../public/diner-device-cookie';

/**
 * The participant token (API §2, ADR-059): who a phone is at a table. Our own HMAC-signed token
 * rather than a JWT library (the plan allows no new dependency): `v1.<claims>.<mac>`, both parts
 * base64url, the MAC an HMAC-SHA256 under `PARTICIPANT_TOKEN_SECRET` over the version and the
 * claims. It names the session, the participant, the restaurant, the organisation and the device
 * it was given to; a route accepts it only together with that same device's `rm_dev` cookie, so a
 * copied token is no use on another phone.
 */
export const PARTICIPANT_TOKEN_COOKIE = 'rm_pt';

/** Domain separation, so this key's MACs mean nothing anywhere else. */
const MAC_CONTEXT = 'rm_pt.v1.';
const VERSION = 'v1';

/** `v1.<claims>.<43 base64url characters>`; the claims are small, 600 characters is plenty. */
const TOKEN_PATTERN = /^v1\.([A-Za-z0-9_-]{1,600})\.([A-Za-z0-9_-]{43})$/;

export interface ParticipantClaims {
  /** Session. */
  sid: string;
  /** Participant. */
  pid: string;
  /** Restaurant. */
  rid: string;
  /** Organisation: the tenant every session route runs in, never taken from the request. */
  oid: string;
  /** The `rm_dev` device the token was given to. */
  dev: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

function mac(encodedClaims: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(`${MAC_CONTEXT}${VERSION}.${encodedClaims}`).digest();
}

export function signParticipantToken(
  claims: Omit<ParticipantClaims, 'exp'>,
  secret: string,
  now = Date.now(),
): string {
  const full: ParticipantClaims = {
    sid: claims.sid,
    pid: claims.pid,
    rid: claims.rid,
    oid: claims.oid,
    dev: claims.dev,
    exp: Math.floor(now / 1000) + PARTICIPANT_TOKEN_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  return `${VERSION}.${encoded}.${mac(encoded, secret).toString('base64url')}`;
}

/** The claims of a token that is well formed, signed with `secret` and not expired. */
export function verifyParticipantToken(
  token: string,
  secret: string,
  now = Date.now(),
): ParticipantClaims | undefined {
  const match = TOKEN_PATTERN.exec(token);
  const encoded = match?.[1];
  const signature = match?.[2];
  if (!encoded || !signature) return undefined;
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(encoded, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (typeof claims !== 'object' || claims === null) return undefined;
  const { sid, pid, rid, oid, dev, exp } = claims as Record<string, unknown>;
  for (const id of [sid, pid, rid, oid, dev]) {
    if (typeof id !== 'string' || !isUuid(id)) return undefined;
  }
  if (typeof exp !== 'number' || !Number.isInteger(exp) || exp * 1000 <= now) return undefined;
  return { sid, pid, rid, oid, dev, exp } as ParticipantClaims;
}

/**
 * Every `rm_pt` value in a `Cookie` header that verifies, first one first. A phone holds one, but
 * a stale one from another domain can arrive beside it; the caller picks the one for its session.
 */
export function readParticipantTokens(
  cookieHeader: string | undefined,
  secret: string,
  now = Date.now(),
): { token: string; claims: ParticipantClaims }[] {
  if (!cookieHeader) return [];
  const found: { token: string; claims: ParticipantClaims }[] = [];
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${PARTICIPANT_TOKEN_COOKIE}=`)) continue;
    const token = trimmed.slice(PARTICIPANT_TOKEN_COOKIE.length + 1);
    const claims = verifyParticipantToken(token, secret, now);
    if (claims) found.push({ token, claims });
  }
  return found;
}

/**
 * `Set-Cookie` for the token, alongside `rm_dev` (same domain and Secure rule). It lasts as long
 * as the token; a closed session's token is refused before then.
 */
export function serializeParticipantCookie(spec: DinerDeviceCookieSpec, token: string): string {
  const parts = [
    `${PARTICIPANT_TOKEN_COOKIE}=${token}`,
    'Path=/',
    `Max-Age=${String(PARTICIPANT_TOKEN_TTL_SECONDS)}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (spec.domain) parts.push(`Domain=${spec.domain}`);
  if (spec.secure) parts.push('Secure');
  return parts.join('; ');
}
