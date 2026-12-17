import { describe, expect, it } from 'vitest';

import {
  dinerDeviceCookieSpec,
  readDinerDevice,
  serializeDinerDeviceCookie,
  signDinerDevice,
  verifyDinerDevice,
} from './diner-device-cookie';

const SECRET = 'a-device-cookie-secret-of-32-chars!!';
const ID = '0193a3c4-5d6e-7f80-9a1b-2c3d4e5f6a7b';

describe('the diner device cookie (ADR-049)', () => {
  it('signs an ID and reads it back', () => {
    const value = signDinerDevice(ID, SECRET);
    expect(value).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(verifyDinerDevice(value, SECRET)).toBe(ID);
    // The same ID signs the same way, whatever its case.
    expect(signDinerDevice(ID.toUpperCase(), SECRET)).toBe(value);
  });

  it('refuses anything not signed with this key', () => {
    const value = signDinerDevice(ID, SECRET);
    const [, signature = ''] = value.split('.');
    const other = '0193a3c4-5d6e-7f80-9a1b-2c3d4e5f6a7c';
    const flipped = `${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
    for (const forged of [
      ID,
      `${ID}.`,
      `${other}.${signature}`,
      `${ID}.${flipped}`,
      `${ID}.${signature}x`,
      signDinerDevice(ID, 'another-secret-another-secret-0000'),
      `not-a-uuid-not-a-uuid-not-a-uuid-123.${signature}`,
      '',
    ]) {
      expect(verifyDinerDevice(forged, SECRET), forged).toBeUndefined();
    }
  });

  it('finds the first genuine rm_dev in a Cookie header', () => {
    const good = signDinerDevice(ID, SECRET);
    expect(readDinerDevice(undefined, SECRET)).toBeUndefined();
    expect(readDinerDevice('a=1; b=2', SECRET)).toBeUndefined();
    expect(readDinerDevice(`a=1; rm_dev=${good}`, SECRET)).toBe(ID);
    expect(readDinerDevice(`rm_dev=${ID}.${'A'.repeat(43)}; rm_dev=${good}`, SECRET)).toBe(ID);
    expect(readDinerDevice(`xrm_dev=${good}`, SECRET)).toBeUndefined();
  });

  it('is a year-long HttpOnly Lax cookie on the parent domain, Secure over HTTPS', () => {
    const local = dinerDeviceCookieSpec({
      AUTH_COOKIE_DOMAIN: 'localhost',
      API_PUBLIC_URL: 'http://localhost:4000',
    });
    expect(local).toEqual({ domain: undefined, secure: false });
    expect(serializeDinerDeviceCookie(local, 'v')).toBe(
      'rm_dev=v; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax',
    );

    const live = dinerDeviceCookieSpec({
      AUTH_COOKIE_DOMAIN: 'Radd.example',
      API_PUBLIC_URL: 'https://api.radd.example',
    });
    expect(live).toEqual({ domain: 'radd.example', secure: true });
    expect(serializeDinerDeviceCookie(live, 'v')).toBe(
      'rm_dev=v; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Domain=radd.example; Secure',
    );
  });
});
