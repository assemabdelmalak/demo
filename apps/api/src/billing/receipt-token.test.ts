import { describe, expect, it } from 'vitest';

import { signReceiptToken, verifyReceiptToken } from './receipt-token';

const CLAIMS = {
  oid: '01900000-0000-7000-8000-0000000000a1',
  sid: '01900000-0000-7000-8000-0000000000b2',
  pid: '01900000-0000-7000-8000-0000000000c3',
};
const SECRET = 'receipt-secret';

describe('receipt tokens (ADR-073)', () => {
  it('names one person at one table, the same way every time', () => {
    const token = signReceiptToken(CLAIMS, SECRET);
    expect(token).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(signReceiptToken(CLAIMS, SECRET)).toBe(token);
    expect(verifyReceiptToken(token, SECRET)).toEqual(CLAIMS);
  });

  it('refuses a token changed anywhere, also in the bits its last character does not need', () => {
    const token = signReceiptToken(CLAIMS, SECRET);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const spellings = Array.from(alphabet).filter((last) =>
      verifyReceiptToken(token.slice(0, -1) + last, SECRET),
    );
    expect(spellings).toEqual([token.at(-1)]);
    for (let at = 0; at < token.length; at += 1) {
      for (const other of 'AB_') {
        if (token[at] === other) continue;
        const changed = token.slice(0, at) + other + token.slice(at + 1);
        expect(verifyReceiptToken(changed, SECRET), String(at)).toBeUndefined();
      }
    }
  });

  it('refuses another secret, another length and anything that is no token', () => {
    const token = signReceiptToken(CLAIMS, SECRET);
    expect(verifyReceiptToken(token, 'another')).toBeUndefined();
    for (const wrong of [
      '',
      token.slice(1),
      `${token}A`,
      `${token}=`,
      '../'.repeat(20),
      'v1.a.b',
    ]) {
      expect(verifyReceiptToken(wrong, SECRET)).toBeUndefined();
    }
  });

  it('is never made for something that is no ID', () => {
    expect(() => signReceiptToken({ ...CLAIMS, pid: 'rami' }, SECRET)).toThrow();
  });
});
