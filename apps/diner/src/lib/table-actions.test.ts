import { describe, expect, it, vi } from 'vitest';

import { leaveTable, removeFromTable } from './table-actions';

const API = 'https://api.test';
const reply = (status: number, body: unknown = {}) =>
  Promise.resolve(Response.json(body, { status }));

describe('leaving and removing (P4-T12)', () => {
  it('leaves the table once, with an idempotency key', async () => {
    const fetchImpl = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => reply(200));
    expect(
      await leaveTable({ apiUrl: API, sessionId: 's1', fetchImpl, newKey: () => 'k1' }),
    ).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/s1/participants/me/leave`);
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('k1');
  });

  it('says why the host could not remove someone', async () => {
    const fetchImpl = vi.fn(() => reply(409, { code: 'PARTICIPANT_HAS_ITEMS' }));
    expect(await removeFromTable({ apiUrl: API, sessionId: 's1', fetchImpl }, 'p1')).toEqual({
      ok: false,
      code: 'PARTICIPANT_HAS_ITEMS',
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `${API}/v1/public/sessions/s1/participants/p1/remove`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(
      await removeFromTable(
        { apiUrl: API, sessionId: 's1', fetchImpl: () => Promise.reject(new Error('offline')) },
        'p1',
      ),
    ).toEqual({ ok: false, code: null });
  });
});
