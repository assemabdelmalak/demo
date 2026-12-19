import { describe, expect, it, vi } from 'vitest';

import { type JoinTableResult, participantEmojiSchema, uuidv7 } from '@radd/shared';

import {
  decideJoin,
  forgetTicket,
  JOIN_EMOJI,
  joinTable,
  type KeyValueStore,
  nameProblem,
  phaseAfterEnd,
  phaseAfterJoin,
  phaseAfterMe,
  rateVisit,
  readMe,
  savedName,
  saveName,
  savedTicket,
  saveTicket,
} from './table-join';

const API = 'https://api.test';

function result(status: JoinTableResult['participant']['status'] = 'active'): JoinTableResult {
  const sessionId = uuidv7();
  const participantId = uuidv7();
  return {
    session: {
      id: sessionId,
      status: 'open',
      version: 3,
      isLocked: status === 'pending_approval',
      hostParticipantId: participantId,
      orderingMode: 'diner_with_approval',
      groupOrdering: true,
      openedAt: '2026-12-18T17:00:00.000Z',
    },
    participant: {
      id: participantId,
      displayName: 'Rami',
      color: '#E4572E',
      emoji: null,
      role: 'guest',
      status,
      isReady: false,
      locale: 'en',
      joinedAt: '2026-12-18T17:00:00.000Z',
      addedByStaff: false,
    },
    token: 'v1.claims.mac',
    pendingUntil: status === 'pending_approval' ? '2026-12-18T17:02:00.000Z' : null,
  };
}

const reply = (status: number, body: unknown = {}) =>
  Promise.resolve(Response.json(body, { status }));

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('joinTable', () => {
  const body = { displayName: 'Rami', locale: 'en' } as const;

  it('joins with the device cookie and reads the answer', async () => {
    const answer = result();
    const fetchImpl = vi.fn<typeof fetch>(() => reply(201, answer));
    expect(await joinTable(API, 'Qr_Token-1', body, fetchImpl)).toEqual({
      kind: 'in',
      result: answer,
    });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/tables/Qr_Token-1/join`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(init?.body as string)).toEqual(body);
  });

  it('registers the phone once and tries again when it has no device cookie yet', async () => {
    const answer = result();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => reply(401, { code: 'DEVICE_REQUIRED' }))
      .mockImplementationOnce(() => reply(201, {}))
      .mockImplementationOnce(() => reply(200, answer));
    expect(await joinTable(API, 'qr', body, fetchImpl)).toEqual({ kind: 'in', result: answer });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `${API}/v1/public/tables/qr/join`,
      `${API}/v1/public/devices`,
      `${API}/v1/public/tables/qr/join`,
    ]);
  });

  it('names why the table did not let the phone in', async () => {
    const refused = async (status: number, code?: string) =>
      joinTable(API, 'qr', body, () => reply(status, code ? { code } : {}));
    expect(await refused(409, 'SESSION_FULL')).toEqual({ kind: 'refused', code: 'SESSION_FULL' });
    expect(await refused(409, 'ORDERING_DISABLED')).toEqual({
      kind: 'refused',
      code: 'ORDERING_DISABLED',
    });
    expect(await refused(429)).toEqual({ kind: 'refused', code: 'RATE_LIMITED' });
    expect(await refused(404, 'TABLE_NOT_FOUND')).toEqual({ kind: 'refused', code: 'TABLE_GONE' });
    expect(await refused(410, 'TABLE_INACTIVE')).toEqual({ kind: 'refused', code: 'TABLE_GONE' });
    expect(await refused(500)).toEqual({ kind: 'refused', code: 'FAILED' });
    expect(await joinTable(API, 'qr', body, () => reply(201, { odd: true }))).toEqual({
      kind: 'refused',
      code: 'FAILED',
    });
    expect(await joinTable(API, 'qr', body, () => Promise.reject(new Error('offline')))).toEqual({
      kind: 'refused',
      code: 'FAILED',
    });
  });
});

describe('readMe', () => {
  it('reads where the phone stands, or says the token ran out or the person is gone', async () => {
    const { token: _token, ...me } = result('pending_approval');
    expect(await readMe(API, me.session.id, () => reply(200, me))).toEqual({ kind: 'me', me });
    expect(await readMe(API, me.session.id, () => reply(401))).toEqual({ kind: 'expired' });
    // The session ended (P4-T12): the phone shows the thank-you screen.
    expect(await readMe(API, me.session.id, () => reply(410))).toEqual({ kind: 'closed' });
    for (const status of [403, 404]) {
      expect(await readMe(API, me.session.id, () => reply(status))).toEqual({ kind: 'gone' });
    }
    await expect(readMe(API, me.session.id, () => reply(503))).rejects.toThrow();
    await expect(readMe(API, me.session.id, () => reply(200, { odd: true }))).rejects.toThrow();
  });
});

describe('decideJoin', () => {
  it('sends the host’s yes or no once, with an idempotency key', async () => {
    const { token: _token, pendingUntil: _until, ...decided } = result('active');
    const fetchImpl = vi.fn<typeof fetch>(() => reply(200, decided));
    expect(await decideJoin(API, 'sid', 'pid', 'approve', fetchImpl)).toEqual(decided);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/sid/participants/pid/approve`);
    expect(new Headers(init?.headers).get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/u);
    expect(await decideJoin(API, 'sid', 'pid', 'deny', () => reply(409))).toBeNull();
    expect(
      await decideJoin(API, 'sid', 'pid', 'deny', () => Promise.reject(new Error('offline'))),
    ).toBeNull();
  });
});

describe('where the join stands', () => {
  it('follows the person’s status after joining', () => {
    const active = result('active');
    expect(phaseAfterJoin({ kind: 'in', result: active })).toEqual({
      kind: 'in',
      sessionId: active.session.id,
      token: active.token,
    });
    const waiting = result('pending_approval');
    expect(phaseAfterJoin({ kind: 'in', result: waiting })).toEqual({
      kind: 'waiting',
      sessionId: waiting.session.id,
      token: waiting.token,
      until: waiting.pendingUntil,
    });
    expect(phaseAfterJoin({ kind: 'in', result: result('removed') })).toEqual({
      kind: 'turnedAway',
    });
    expect(phaseAfterJoin({ kind: 'refused', code: 'SESSION_FULL' })).toEqual({
      kind: 'refused',
      code: 'SESSION_FULL',
    });
  });

  it('follows the person’s status on a later look, keeping the phone’s token', () => {
    const { token: _token, ...me } = result('active');
    expect(phaseAfterMe(me, 'kept')).toEqual({
      kind: 'in',
      sessionId: me.session.id,
      token: 'kept',
    });
    const { token: _t, ...waiting } = result('pending_approval');
    expect(phaseAfterMe(waiting, 'kept').kind).toBe('waiting');
    const { token: _r, ...removed } = result('removed');
    expect(phaseAfterMe(removed, 'kept')).toEqual({ kind: 'turnedAway' });
  });
});

describe('when the table view ends (P4-T12)', () => {
  it('shows the thank-you screen when the table closed, and "ask again" when removed', () => {
    const joined = result();
    const me = (status: JoinTableResult['participant']['status']) => ({
      kind: 'me' as const,
      me: { ...joined, participant: { ...joined.participant, status }, pendingUntil: null },
    });
    const sid = joined.session.id;
    expect(phaseAfterEnd(sid, { kind: 'closed' })).toEqual({ kind: 'closed', sessionId: sid });
    expect(phaseAfterEnd(sid, me('removed'))).toEqual({ kind: 'turnedAway' });
    expect(phaseAfterEnd(sid, me('left'))).toEqual({ kind: 'out' });
    expect(phaseAfterEnd(sid, { kind: 'gone' })).toEqual({ kind: 'out' });
    expect(phaseAfterEnd(sid, null)).toEqual({ kind: 'out' });
  });

  it('sends the rating with an idempotency key, and says whether it was kept', async () => {
    const fetchImpl = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      reply(200, { rating: 4 }),
    );
    expect(await rateVisit(API, 'sid-1', 4, fetchImpl)).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/sid-1/feedback`);
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', body: '{"rating":4}' });
    expect(new Headers(init?.headers).get('idempotency-key')).toBeTruthy();
    expect(await rateVisit(API, 'sid-1', 4, () => reply(409, { code: 'SESSION_NOT_ENDED' }))).toBe(
      false,
    );
    expect(await rateVisit(API, 'sid-1', 4, () => Promise.reject(new Error('offline')))).toBe(
      false,
    );
  });
});

describe('nameProblem', () => {
  it('says what is wrong with a typed name, or nothing', () => {
    expect(nameProblem('Rami')).toBeNull();
    expect(nameProblem('  رامي  ')).toBeNull();
    expect(nameProblem('   ')).toBe('required');
    expect(nameProblem('a'.repeat(25))).toBe('tooLong');
    expect(nameProblem('a'.repeat(24))).toBeNull();
    expect(nameProblem('Ra\u202Emi')).toBe('invalid');
  });

  it('offers only emoji the API takes', () => {
    for (const emoji of JOIN_EMOJI)
      expect(participantEmojiSchema.safeParse(emoji).success).toBe(true);
  });
});

describe('what the phone keeps', () => {
  it('keeps the name and emoji, and drops a kept name that no longer passes the rules', () => {
    const store = memoryStore();
    expect(savedName(store)).toBeNull();
    saveName({ displayName: 'Rami', emoji: '🌿' }, store);
    expect(savedName(store)).toEqual({ displayName: 'Rami', emoji: '🌿' });
    store.data.set('radd.diner.name', JSON.stringify({ displayName: '', emoji: '🌿' }));
    expect(savedName(store)).toBeNull();
    store.data.set('radd.diner.name', JSON.stringify({ displayName: 'Rami', emoji: 'xx' }));
    expect(savedName(store)).toEqual({ displayName: 'Rami', emoji: null });
    store.data.set('radd.diner.name', '{not json');
    expect(savedName(store)).toBeNull();
  });

  it('keeps one ticket per table and forgets it', () => {
    const store = memoryStore();
    saveTicket('qr-a', { sessionId: 's1', token: 't1' }, store);
    expect(savedTicket('qr-a', store)).toEqual({ sessionId: 's1', token: 't1' });
    expect(savedTicket('qr-b', store)).toBeNull();
    forgetTicket('qr-a', store);
    expect(savedTicket('qr-a', store)).toBeNull();
  });

  it('works with storage switched off', () => {
    expect(savedName(null)).toBeNull();
    expect(() => {
      saveName({ displayName: 'Rami', emoji: null }, null);
    }).not.toThrow();
    expect(savedTicket('qr', null)).toBeNull();
  });
});
