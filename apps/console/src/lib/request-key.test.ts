import { afterEach, describe, expect, it, vi } from 'vitest';

import { isUuid } from '@radd/shared';

import { requestKey, uuidV4FromBytes } from './request-key';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestKey (a tablet on plain HTTP)', () => {
  it('uses the browser’s own UUID where it has one', () => {
    const randomUUID = vi.fn(() => '00000000-0000-4000-8000-000000000001');
    const getRandomValues = vi.fn();
    vi.stubGlobal('crypto', { randomUUID, getRandomValues });
    expect(requestKey()).toBe('00000000-0000-4000-8000-000000000001');
    expect(getRandomValues).not.toHaveBeenCalled();
  });

  it('makes a UUID v4 from 16 random bytes where randomUUID is missing', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(0xff));
    vi.stubGlobal('crypto', { getRandomValues });
    const key = requestKey();
    expect(key).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(isUuid(key)).toBe(true);
    expect(getRandomValues.mock.calls[0]?.[0]).toHaveLength(16);
  });

  it('sets the version and variant bits whatever the bytes are', () => {
    expect(uuidV4FromBytes(new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000');
    expect(isUuid(uuidV4FromBytes(new Uint8Array(16).fill(0x5a)))).toBe(true);
  });
});
