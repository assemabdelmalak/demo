import { describe, expect, it, vi } from 'vitest';

import { uuidv7 } from '@radd/shared';

import { signDinerDevice } from '../public/diner-device-cookie';
import { signParticipantToken } from '../sessions/participant-token';
import {
  checkParticipantHandshake,
  type ParticipantHandshakeChecks,
  type ParticipantStanding,
} from './participant-handshake';

const DEVICE_SECRET = 'x'.repeat(32);
const TOKEN_SECRET = 't'.repeat(32);
const DINER = 'https://m.radd.test';

function checks(overrides: Partial<ParticipantHandshakeChecks> = {}) {
  return {
    dinerOrigin: DINER,
    deviceCookieSecret: DEVICE_SECRET,
    participantTokenSecret: TOKEN_SECRET,
    allowDevice: vi.fn(() => Promise.resolve(true)),
    standing: vi.fn((): Promise<ParticipantStanding> => Promise.resolve('active')),
    ...overrides,
  };
}

describe('checkParticipantHandshake (ADR-060)', () => {
  const deviceId = uuidv7();
  const cookie = `rm_dev=${signDinerDevice(deviceId, DEVICE_SECRET)}`;
  const claims = { sid: uuidv7(), pid: uuidv7(), rid: uuidv7(), oid: uuidv7(), dev: deviceId };
  const token = signParticipantToken(claims, TOKEN_SECRET);

  it('accepts the phone the token was given to while its holder is at the table', async () => {
    const c = checks();
    const result = await checkParticipantHandshake({ origin: DINER, cookie, auth: { token } }, c);
    expect(result).toEqual({ ok: true, claims: { ...claims, exp: expect.any(Number) as number } });
    expect(c.allowDevice).toHaveBeenCalledWith(deviceId);
    expect(c.standing).toHaveBeenCalledWith(expect.objectContaining(claims));
  });

  it('refuses forged, copied, expired or malformed tokens before any limit or read', async () => {
    const otherDevice = uuidv7();
    const cases = [
      [{ origin: 'https://evil.test', cookie, auth: { token } }, 'ORIGIN_NOT_ALLOWED'],
      [{ origin: DINER, cookie: undefined, auth: { token } }, 'DEVICE_REQUIRED'],
      [{ origin: DINER, cookie, auth: { token, restaurantId: claims.rid } }, 'HANDSHAKE_INVALID'],
      [{ origin: DINER, cookie, auth: { token: '' } }, 'HANDSHAKE_INVALID'],
      [{ origin: DINER, cookie, auth: { token: 'v1.abc.def' } }, 'PARTICIPANT_TOKEN_REQUIRED'],
      [
        { origin: DINER, cookie, auth: { token: signParticipantToken(claims, 'u'.repeat(32)) } },
        'PARTICIPANT_TOKEN_REQUIRED',
      ],
      // A token copied from another phone: genuine, but not this device's.
      [
        {
          origin: DINER,
          cookie,
          auth: { token: signParticipantToken({ ...claims, dev: otherDevice }, TOKEN_SECRET) },
        },
        'PARTICIPANT_TOKEN_REQUIRED',
      ],
      [
        {
          origin: DINER,
          cookie,
          auth: { token: signParticipantToken(claims, TOKEN_SECRET, Date.now() - 13 * 3600_000) },
        },
        'PARTICIPANT_TOKEN_REQUIRED',
      ],
    ] as const;
    for (const [request, refusal] of cases) {
      const c = checks();
      expect(await checkParticipantHandshake(request, c)).toEqual({ ok: false, refusal });
      expect(c.allowDevice).not.toHaveBeenCalled();
      expect(c.standing).not.toHaveBeenCalled();
    }
  });

  it('refuses a busy device before reading the database', async () => {
    const c = checks({ allowDevice: vi.fn(() => Promise.resolve(false)) });
    expect(await checkParticipantHandshake({ origin: DINER, cookie, auth: { token } }, c)).toEqual({
      ok: false,
      refusal: 'RATE_LIMITED',
    });
    expect(c.standing).not.toHaveBeenCalled();
  });

  it('refuses whoever is not at the table now, with the reason', async () => {
    const cases = [
      ['pending', 'PARTICIPANT_PENDING'],
      ['not_active', 'PARTICIPANT_NOT_ACTIVE'],
      ['closed', 'SESSION_CLOSED'],
    ] as const;
    for (const [standing, refusal] of cases) {
      const c = checks({ standing: vi.fn(() => Promise.resolve(standing)) });
      expect(
        await checkParticipantHandshake({ origin: undefined, cookie, auth: { token } }, c),
      ).toEqual({ ok: false, refusal });
    }
  });

  it('answers UNAVAILABLE when the standing cannot be read', async () => {
    const c = checks({ standing: vi.fn(() => Promise.reject(new Error('db down'))) });
    expect(await checkParticipantHandshake({ origin: DINER, cookie, auth: { token } }, c)).toEqual({
      ok: false,
      refusal: 'UNAVAILABLE',
    });
  });
});
