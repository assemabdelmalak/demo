import { afterEach, describe, expect, it, vi } from 'vitest';

import { HttpDinerRevalidator } from './diner-revalidator';

const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('HttpDinerRevalidator', () => {
  it("sends the tags and the secret to the diner's own address and follows no redirect", async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetch);
    await new HttpDinerRevalidator('http://diner.test', 's3cret', logger).revalidate(['menu:a']);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('http://diner.test/api/revalidate');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'x-revalidate-secret': 's3cret' },
      body: JSON.stringify({ tags: ['menu:a'] }),
      // A redirect would carry the secret on to wherever it points (security review of Phase 2).
      redirect: 'error',
    });
  });

  it('never fails the publish when the diner cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('redirect mode is error'))),
    );
    await expect(
      new HttpDinerRevalidator('http://diner.test', 's3cret', logger).revalidate(['menu:a']),
    ).resolves.toBeUndefined();
  });
});
