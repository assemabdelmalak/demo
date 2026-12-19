import { describe, expect, it, vi } from 'vitest';

import { type SessionWaiterCallView, uuidv7 } from '@radd/shared';

import { callStaff, myCalls, readMyCalls } from './call-staff';
import { CallStore, callsHeadline, openCalls } from './call-store';
import { type KeyValueStore, savedTicket, saveTicket } from './table-join';

const API = 'https://api.test';
const QR = 'AbCdEfGhIjKl';
const SESSION = '0193f7a0-0000-7000-8000-000000000001';
const ME = uuidv7();
const AT = '2026-12-19T10:00:00.000Z';

function call(overrides: Partial<SessionWaiterCallView> = {}): SessionWaiterCallView {
  return {
    id: uuidv7(),
    type: 'water',
    status: 'open',
    participantId: ME,
    createdAt: AT,
    acknowledgedAt: null,
    ...overrides,
  };
}

const sessionView = {
  id: SESSION,
  status: 'open',
  version: 3,
  isLocked: false,
  hostParticipantId: null,
  orderingMode: 'browse_only',
  groupOrdering: false,
  openedAt: AT,
};

function memory(): KeyValueStore & { data: Map<string, string> } {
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

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const table = { apiUrl: API, qrToken: QR, locale: 'en' as const };

describe('calling staff from the phone (P4-T11, ADR-065)', () => {
  it('calls from the table’s code without a ticket, and keeps a silent guest’s ticket', async () => {
    const store = memory();
    const made = call();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json(201, {
        session: sessionView,
        call: made,
        participant: {
          id: ME,
          displayName: 'Guest',
          color: '#e4572e',
          emoji: null,
          role: 'guest',
          status: 'active',
          isReady: false,
          locale: 'en',
          joinedAt: AT,
          addedByStaff: false,
        },
        token: 'tok',
      }),
    );
    const answer = await callStaff(table, 'water', fetchImpl, store);
    expect(fetchImpl).toHaveBeenCalledWith(
      `${API}/v1/public/tables/${QR}/waiter-calls`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ type: 'water', locale: 'en' }),
      }),
    );
    expect(answer).toEqual({ kind: 'called', call: made, sessionId: SESSION, joined: true });
    expect(savedTicket(QR, store)).toEqual({ sessionId: SESSION, token: 'tok' });
  });

  it('calls for a locked table without a person, keeping nothing', async () => {
    const store = memory();
    const made = call({ participantId: null });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json(201, { session: sessionView, call: made, participant: null, token: null }),
      );
    const answer = await callStaff(table, 'allergy_help', fetchImpl, store);
    expect(answer).toMatchObject({ kind: 'called', joined: false });
    expect(store.data.size).toBe(0);
  });

  it('calls as the phone’s person when it holds a ticket, and falls back to the code', async () => {
    const store = memory();
    saveTicket(QR, { sessionId: SESSION, token: 'tok' }, store);
    const made = call();
    const asPerson = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(201, { session: sessionView, call: made }));
    expect(await callStaff(table, 'water', asPerson, store)).toMatchObject({
      kind: 'called',
      joined: false,
    });
    expect(asPerson.mock.calls[0]?.[0]).toBe(`${API}/v1/public/sessions/${SESSION}/waiter-calls`);

    // No longer at that table: the ticket goes, and the call is made from the code.
    const gone = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(403, { code: 'PARTICIPANT_NOT_ACTIVE' }))
      .mockResolvedValueOnce(
        json(201, { session: sessionView, call: made, participant: null, token: null }),
      );
    expect(await callStaff(table, 'water', gone, store)).toMatchObject({ kind: 'called' });
    expect(gone.mock.calls[1]?.[0]).toBe(`${API}/v1/public/tables/${QR}/waiter-calls`);
    expect(savedTicket(QR, store)).toBeNull();
  });

  it('says when it is too soon, with the wait, and when the call failed', async () => {
    const store = memory();
    const soon = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(429, { code: 'RATE_LIMITED' }, { 'retry-after': '42' }));
    expect(await callStaff(table, 'water', soon, store)).toEqual({
      kind: 'limited',
      retryAfter: 42,
    });
    const broken = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'));
    expect(await callStaff(table, 'water', broken, store)).toEqual({ kind: 'failed' });
    const odd = vi.fn<typeof fetch>().mockResolvedValue(json(201, { nope: true }));
    expect(await callStaff(table, 'water', odd, store)).toEqual({ kind: 'failed' });
  });

  it('gets a device cookie first when the phone has none', async () => {
    const store = memory();
    const made = call({ participantId: null });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(401, { code: 'DEVICE_REQUIRED' }))
      .mockResolvedValueOnce(json(200, { deviceId: uuidv7() }))
      .mockResolvedValueOnce(
        json(201, { session: sessionView, call: made, participant: null, token: null }),
      );
    expect(await callStaff(table, 'water', fetchImpl, store)).toMatchObject({ kind: 'called' });
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`${API}/v1/public/devices`);
  });

  it('reads only this person’s calls from the table', async () => {
    const store = memory();
    expect(await readMyCalls(API, QR, vi.fn<typeof fetch>(), store)).toBeNull();
    saveTicket(QR, { sessionId: SESSION, token: 'tok' }, store);
    const mine = call({ status: 'acknowledged', acknowledgedAt: AT });
    const theirs = call({ participantId: uuidv7() });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json(200, {
        session: { ...sessionView, splitMode: 'by_person', lbpRateSnapshot: null },
        me: { participantId: ME },
        participants: [],
        items: [],
        rounds: [],
        waiterCalls: [mine, theirs],
        billSummary: null,
      }),
    );
    expect(await readMyCalls(API, QR, fetchImpl, store)).toEqual([mine]);
    expect(myCalls([mine, theirs, call({ participantId: null })], ME)).toEqual([mine]);
  });
});

describe('the phone’s calls store', () => {
  it('keeps only calls still waiting, and says the most urgent word', () => {
    const store = new CallStore();
    const water = call();
    store.set([water, call({ status: 'resolved' })]);
    expect(store.get().calls).toEqual([water]);
    expect(callsHeadline(store.get().calls)).toBe('sent');
    store.upsert({ ...water, status: 'acknowledged', acknowledgedAt: AT });
    expect(callsHeadline(store.get().calls)).toBe('onTheWay');
    store.upsert({ ...water, status: 'resolved' });
    expect(store.get().calls).toEqual([]);
    expect(callsHeadline([])).toBeNull();
    expect(openCalls([call({ status: 'cancelled' })])).toEqual([]);
  });

  it('opens the sheet on request and hands over a call asked for once', () => {
    const store = new CallStore();
    const heard = vi.fn();
    store.subscribe(heard);
    store.open();
    expect(store.get().asks).toBe(1);
    store.request('allergy_help');
    expect(store.get()).toMatchObject({ asks: 2, requested: 'allergy_help' });
    expect(store.takeRequest()).toBe('allergy_help');
    expect(store.takeRequest()).toBeNull();
    // The same calls again change nothing, so nothing re-renders.
    const before = heard.mock.calls.length;
    store.set([]);
    expect(heard.mock.calls.length).toBe(before);
  });
});
