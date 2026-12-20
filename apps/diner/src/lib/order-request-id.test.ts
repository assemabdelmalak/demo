import { afterEach, describe, expect, it, vi } from 'vitest';

import { orderRequestId } from './order-request-id';

afterEach(() => vi.unstubAllGlobals());

describe('orderRequestId', () => {
  it('uses the native UUID generator when the browser provides it', () => {
    const randomUUID = vi.fn(() => '00000000-0000-4000-8000-000000000001');
    const getRandomValues = vi.fn();
    vi.stubGlobal('crypto', { randomUUID, getRandomValues });

    expect(orderRequestId()).toBe('00000000-0000-4000-8000-000000000001');
    expect(randomUUID).toHaveBeenCalledOnce();
    expect(getRandomValues).not.toHaveBeenCalled();
  });

  it('uses 16 platform random bytes when randomUUID is unavailable', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(0xab));
    vi.stubGlobal('crypto', { getRandomValues });

    expect(orderRequestId()).toBe('abababab-abab-4bab-abab-abababababab');
    expect(getRandomValues).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array));
    expect(getRandomValues.mock.calls[0]?.[0]).toHaveLength(16);
  });
});
