import { describe, expect, it, vi } from 'vitest';

import { uuidv7 } from '@radd/shared';

import { signDinerDevice } from '../public/diner-device-cookie';
import { checkDinerHandshake, type DinerHandshakeChecks } from './diner-handshake';

const SECRET = 'x'.repeat(32);
const DINER = 'https://m.radd.test';

function checks(overrides: Partial<DinerHandshakeChecks> = {}) {
  return {
    dinerOrigin: DINER,
    deviceCookieSecret: SECRET,
    allowDevice: vi.fn(() => Promise.resolve(true)),
    isLiveRestaurant: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  };
}

describe('checkDinerHandshake (ADR-053)', () => {
  const deviceId = uuidv7();
  const cookie = `theme=dark; rm_dev=${signDinerDevice(deviceId, SECRET)}`;
  const restaurantId = uuidv7();

  it('accepts a genuine device on the diner site for a live restaurant', async () => {
    const c = checks();
    expect(await checkDinerHandshake({ origin: DINER, cookie, auth: { restaurantId } }, c)).toEqual(
      { ok: true, deviceId, handshake: { restaurantId } },
    );
    expect(c.allowDevice).toHaveBeenCalledWith(deviceId);
    expect(c.isLiveRestaurant).toHaveBeenCalledWith(restaurantId);
  });

  it('accepts a request with no Origin (not a browser) when the cookie is genuine', async () => {
    expect(
      await checkDinerHandshake({ origin: undefined, cookie, auth: { restaurantId } }, checks()),
    ).toMatchObject({ ok: true });
  });

  it('refuses strangers before any limit or database read', async () => {
    const cases = [
      [{ origin: 'https://evil.test', cookie, auth: { restaurantId } }, 'ORIGIN_NOT_ALLOWED'],
      [{ origin: DINER, cookie: undefined, auth: { restaurantId } }, 'DEVICE_REQUIRED'],
      [
        { origin: DINER, cookie: `rm_dev=${signDinerDevice(deviceId, 'y'.repeat(32))}`, auth: {} },
        'DEVICE_REQUIRED',
      ],
      [{ origin: DINER, cookie, auth: undefined }, 'HANDSHAKE_INVALID'],
      [{ origin: DINER, cookie, auth: { restaurantId: 'tayta' } }, 'HANDSHAKE_INVALID'],
      [{ origin: DINER, cookie, auth: { restaurantId, token: 't' } }, 'HANDSHAKE_INVALID'],
    ] as const;
    for (const [request, refusal] of cases) {
      const c = checks();
      expect(await checkDinerHandshake(request, c)).toEqual({ ok: false, refusal });
      expect(c.allowDevice).not.toHaveBeenCalled();
      expect(c.isLiveRestaurant).not.toHaveBeenCalled();
    }
  });

  it('refuses a device over its limit without reading the restaurant', async () => {
    const c = checks({ allowDevice: vi.fn(() => Promise.resolve(false)) });
    expect(await checkDinerHandshake({ origin: DINER, cookie, auth: { restaurantId } }, c)).toEqual(
      { ok: false, refusal: 'RATE_LIMITED' },
    );
    expect(c.isLiveRestaurant).not.toHaveBeenCalled();
  });

  it('tells a restaurant that is not live from a check that could not be made', async () => {
    const request = { origin: DINER, cookie, auth: { restaurantId } };
    expect(
      await checkDinerHandshake(
        request,
        checks({ isLiveRestaurant: () => Promise.resolve(false) }),
      ),
    ).toEqual({ ok: false, refusal: 'RESTAURANT_NOT_FOUND' });
    expect(
      await checkDinerHandshake(
        request,
        checks({ isLiveRestaurant: () => Promise.reject(new Error('db down')) }),
      ),
    ).toEqual({ ok: false, refusal: 'UNAVAILABLE' });
  });
});
