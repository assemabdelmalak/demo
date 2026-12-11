import { describe, expect, it, vi } from 'vitest';

import { type Failure, type Result } from './auth-errors';
import { fingerprint, idempotentMutation, keepsKey } from './use-idempotent-mutation';

function keys() {
  let next = 0;
  return () => `key-${String((next += 1))}`;
}

const failed = (failure: Failure): Result<never> => ({ ok: false, failure });
const code = (status: number, value = 'SOMETHING'): Failure => ({
  kind: 'code',
  code: value,
  status,
});

describe('keepsKey', () => {
  it('keeps the key when the write may have happened or may still be running', () => {
    for (const failure of [
      { kind: 'network' },
      { kind: 'rate-limited', retryAfterSeconds: 3 },
      code(500, 'INTERNAL'),
      code(503, 'SERVICE_UNAVAILABLE'),
      code(408),
      code(409, 'IDEMPOTENCY_IN_PROGRESS'),
      { kind: 'unknown', status: null },
      { kind: 'unknown', status: 502 },
      { kind: 'unknown', status: 408 },
    ] satisfies Failure[]) {
      expect(keepsKey(failure), JSON.stringify(failure)).toBe(true);
    }
  });

  it('drops it after a final 4xx', () => {
    for (const failure of [
      code(400, 'VALIDATION_FAILED'),
      code(401, 'UNAUTHENTICATED'),
      code(403, 'FORBIDDEN'),
      code(404, 'NOT_FOUND'),
      code(409, 'SLUG_TAKEN'),
      code(422, 'IDEMPOTENCY_MISMATCH'),
      { kind: 'unknown', status: 400 },
    ] satisfies Failure[]) {
      expect(keepsKey(failure), JSON.stringify(failure)).toBe(false);
    }
  });
});

describe('fingerprint', () => {
  it('ignores key order, at any depth, but not array order or values', () => {
    expect(fingerprint({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(
      fingerprint({ b: { d: [1, 2], c: 2 }, a: 1 }),
    );
    expect(fingerprint({ d: [1, 2] })).not.toBe(fingerprint({ d: [2, 1] }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
    expect(fingerprint('x')).toBe('"x"');
  });
});

describe('idempotentMutation', () => {
  it('reuses the key for the same input across network failures, then starts afresh', async () => {
    const outcomes: Result<string>[] = [
      failed({ kind: 'network' }),
      failed(code(502)),
      { ok: true, data: 'made' },
    ];
    const mutate = vi.fn((_input: { name: string }, _key: string) =>
      Promise.resolve(outcomes.shift() ?? { ok: true as const, data: 'again' }),
    );
    const run = idempotentMutation(mutate, keys());
    await run({ name: 'Beit Tayta' });
    await run({ name: 'Beit Tayta' });
    await expect(run({ name: 'Beit Tayta' })).resolves.toEqual({ ok: true, data: 'made' });
    // After a success the same input is a new attempt (a second, deliberate submit).
    await run({ name: 'Beit Tayta' });
    expect(mutate.mock.calls.map(([, key]) => key)).toEqual(['key-1', 'key-1', 'key-1', 'key-2']);
  });

  it('takes a new key for a different input, even mid-attempt', async () => {
    const mutate = vi.fn((_input: { name: string }, _key: string) =>
      Promise.resolve(failed({ kind: 'network' })),
    );
    const run = idempotentMutation(mutate, keys());
    await run({ name: 'One' });
    await run({ name: 'Two' });
    await run({ name: 'Two' });
    expect(mutate.mock.calls.map(([, key]) => key)).toEqual(['key-1', 'key-2', 'key-2']);
  });

  it('drops the key after a final 4xx, so a resubmit is checked afresh', async () => {
    const mutate = vi.fn((_input: string, _key: string) =>
      Promise.resolve(failed(code(409, 'SLUG_TAKEN'))),
    );
    const run = idempotentMutation(mutate, keys());
    await run('beit-tayta');
    await run('beit-tayta');
    expect(mutate.mock.calls.map(([, key]) => key)).toEqual(['key-1', 'key-2']);
  });

  it('keeps the key while the first request is still running', async () => {
    const mutate = vi
      .fn<(input: string, key: string) => Promise<Result<string>>>()
      .mockResolvedValueOnce(failed(code(409, 'IDEMPOTENCY_IN_PROGRESS')))
      .mockResolvedValueOnce({ ok: true, data: 'done' });
    const run = idempotentMutation(mutate, keys());
    await run('x');
    await run('x');
    expect(mutate.mock.calls.map(([, key]) => key)).toEqual(['key-1', 'key-1']);
  });

  it("does not let an older attempt's answer end a newer one", async () => {
    let finishFirst: (result: Result<string>) => void = () => undefined;
    const mutate = vi
      .fn<(input: string, key: string) => Promise<Result<string>>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(failed({ kind: 'network' }));
    const run = idempotentMutation(mutate, keys());
    const first = run('old');
    await run('new');
    finishFirst({ ok: true, data: 'old done' });
    await first;
    await run('new');
    expect(mutate.mock.calls.map(([input, key]) => `${input}:${key}`)).toEqual([
      'old:key-1',
      'new:key-2',
      'new:key-2',
    ]);
  });

  it('uses a random UUID by default', async () => {
    const mutate = vi.fn((_input: string, _key: string) =>
      Promise.resolve({ ok: true as const, data: 1 }),
    );
    await idempotentMutation(mutate)('x');
    expect(mutate.mock.calls[0]?.[1]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
