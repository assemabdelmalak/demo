import { describe, expect, it, vi } from 'vitest';

import { readMyReceipt, receiptPath } from './my-receipt';

const API = 'https://api.test';
const TOKEN = 'Ab-_9'.repeat(17) + 'x';

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('receiptPath', () => {
  it('opens the receipt on the address the phone is using', () => {
    expect(receiptPath(`https://m.radd.test/receipt/${TOKEN}`)).toBe(`/receipt/${TOKEN}`);
    expect(receiptPath(`http://localhost:3000/receipt/${TOKEN}`)).toBe(`/receipt/${TOKEN}`);
  });

  it('takes a link to a receipt only', () => {
    for (const link of [
      'https://m.radd.test/',
      'https://m.radd.test/t/abc',
      'https://m.radd.test/receipt/',
      'https://m.radd.test/receipt/a/b',
      'https://m.radd.test//evil.test/receipt/a',
      '/receipt/abc',
      '',
    ]) {
      expect(receiptPath(link), link).toBeNull();
    }
  });
});

describe('readMyReceipt', () => {
  it('reads the phone’s own receipt with its cookies, and keeps nothing', async () => {
    const fetchImpl = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      reply(200, { receiptUrl: `https://m.radd.test/receipt/${TOKEN}` }),
    );
    expect(await readMyReceipt(API, 'sid-1', fetchImpl)).toEqual({
      kind: 'page',
      path: `/receipt/${TOKEN}`,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/sid-1/receipt`);
    expect(init).toMatchObject({ credentials: 'include', cache: 'no-store' });
  });

  it('tells no receipt from one that could not be read', async () => {
    expect(await readMyReceipt(API, 'sid-1', () => reply(200, { receiptUrl: null }))).toEqual({
      kind: 'none',
    });
    const failed = { kind: 'failed' };
    expect(await readMyReceipt(API, 'sid-1', () => reply(403, {}))).toEqual(failed);
    expect(await readMyReceipt(API, 'sid-1', () => reply(200, { other: 1 }))).toEqual(failed);
    expect(
      await readMyReceipt(API, 'sid-1', () => reply(200, { receiptUrl: 'https://evil.test/x' })),
    ).toEqual(failed);
    expect(await readMyReceipt(API, 'sid-1', () => Promise.reject(new Error('offline')))).toEqual(
      failed,
    );
  });
});
