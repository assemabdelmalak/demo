import { describe, expect, it } from 'vitest';

import { PARTICIPANT_TOKEN_TTL_SECONDS, uuidv7 } from '@radd/shared';

import { signDinerDevice } from '../public/diner-device-cookie';
import {
  readParticipantTokens,
  serializeParticipantCookie,
  signParticipantToken,
  verifyParticipantToken,
} from './participant-token';
import { participantOf, sessionIdFromUrl } from './participant-token.guard';

const SECRET = 'participant-secret-participant-secret';
const DEVICE_SECRET = 'device-secret-device-secret-device';
const claims = () => ({
  sid: uuidv7(),
  pid: uuidv7(),
  rid: uuidv7(),
  oid: uuidv7(),
  dev: uuidv7(),
});

describe('participant token (ADR-059)', () => {
  it('round-trips its claims and expires after 12 hours', () => {
    const now = Date.UTC(2026, 11, 18, 12);
    const c = claims();
    const token = signParticipantToken(c, SECRET, now);
    expect(token).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(verifyParticipantToken(token, SECRET, now)).toEqual({
      ...c,
      exp: now / 1000 + PARTICIPANT_TOKEN_TTL_SECONDS,
    });
    expect(
      verifyParticipantToken(token, SECRET, now + PARTICIPANT_TOKEN_TTL_SECONDS * 1000),
    ).toBeUndefined();
  });

  it('refuses another key, a changed claim and garbage', () => {
    const token = signParticipantToken(claims(), SECRET);
    expect(verifyParticipantToken(token, 'another-secret-another-secret')).toBeUndefined();
    const [version, body, mac] = token.split('.');
    const changed = JSON.parse(Buffer.from(body ?? '', 'base64url').toString()) as Record<
      string,
      unknown
    >;
    changed.pid = uuidv7();
    const forged = `${version ?? ''}.${Buffer.from(JSON.stringify(changed)).toString('base64url')}.${mac ?? ''}`;
    expect(verifyParticipantToken(forged, SECRET)).toBeUndefined();
    for (const bad of ['', 'v1..', 'v2.abc.def', `${token}x`, token.replace('v1.', 'v0.')]) {
      expect(verifyParticipantToken(bad, SECRET)).toBeUndefined();
    }
  });

  it('sets an HttpOnly, Lax cookie on the parent domain, Secure over HTTPS', () => {
    expect(serializeParticipantCookie({ domain: '.radd.app', secure: true }, 'v1.a.b')).toBe(
      'rm_pt=v1.a.b; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax; Domain=.radd.app; Secure',
    );
  });

  it('accepts a token only for its session and with its own device cookie', () => {
    const c = claims();
    const token = signParticipantToken(c, SECRET);
    const env = { PARTICIPANT_TOKEN_SECRET: SECRET, DEVICE_COOKIE_SECRET: DEVICE_SECRET };
    const device = `rm_dev=${signDinerDevice(c.dev, DEVICE_SECRET)}`;
    const request = (cookie?: string) => ({
      url: `/v1/public/sessions/${c.sid}/participants/me`,
      headers: cookie === undefined ? {} : { cookie },
    });
    expect(participantOf(request(`${device}; rm_pt=${token}`), c.sid, env).claims?.pid).toBe(c.pid);
    expect(participantOf(request(device), c.sid, env).refusal).toBe('PARTICIPANT_TOKEN_REQUIRED');
    // Copied to another phone.
    const other = `rm_dev=${signDinerDevice(uuidv7(), DEVICE_SECRET)}`;
    expect(participantOf(request(`${other}; rm_pt=${token}`), c.sid, env).refusal).toBe(
      'PARTICIPANT_TOKEN_REQUIRED',
    );
    expect(participantOf(request(`${device}; rm_pt=${token}`), uuidv7(), env).refusal).toBe(
      'PARTICIPANT_NOT_ACTIVE',
    );
    expect(readParticipantTokens(`rm_pt=junk; rm_pt=${token}`, SECRET)).toHaveLength(1);
  });

  it('finds the session in a diner session route only', () => {
    const sid = uuidv7();
    expect(sessionIdFromUrl(`/v1/public/sessions/${sid}/lock`)).toBe(sid);
    expect(sessionIdFromUrl(`/v1/public/sessions/${sid.toUpperCase()}?x=1`)).toBe(sid);
    expect(sessionIdFromUrl(`/v1/sessions/${sid}/lock`)).toBeUndefined();
    expect(sessionIdFromUrl('/v1/public/sessions/not-a-uuid/lock')).toBeUndefined();
  });
});
