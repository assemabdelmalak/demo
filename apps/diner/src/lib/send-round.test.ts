import { describe, expect, it, vi } from 'vitest';

import {
  type SendRoundResult,
  type SessionItemView,
  type SessionState,
  type SessionStateParticipant,
  SessionStore,
  uuidv7,
} from '@radd/shared';

import {
  isHost,
  keepsKey,
  lineProblem,
  linesSignature,
  phonesSend,
  readRefusal,
  sendPlan,
  sendRound,
  withPriceChanges,
  withRound,
} from './send-round';

const API = 'https://api.test';
const SESSION = '0193f7a0-0000-7000-8000-000000000001';
const RAMI = uuidv7();
const NOUR = uuidv7();
const LINA = uuidv7();
const NONE = { itemIds: new Set<string>(), optionIds: new Set<string>() };

function person(
  id: string,
  displayName: string,
  overrides: Partial<SessionStateParticipant> = {},
): SessionStateParticipant {
  return {
    id,
    displayName,
    color: '#e4572e',
    emoji: null,
    role: id === RAMI ? 'host' : 'guest',
    status: 'active',
    isReady: false,
    locale: 'en',
    joinedAt: '2026-12-18T17:00:00.000Z',
    addedByStaff: false,
    online: true,
    ...overrides,
  };
}

function item(overrides: Partial<SessionItemView> = {}): SessionItemView {
  return {
    id: uuidv7(),
    participantId: RAMI,
    menuItemId: uuidv7(),
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 600,
    optionsPriceMinor: 0,
    lineTotalMinor: 600,
    name: { en: 'Hummus', ar: 'حمص' },
    variantName: null,
    optionsSnapshot: [],
    removedIngredients: [],
    status: 'draft',
    roundId: null,
    shares: [],
    flags: [],
    priceChangedFromMinor: null,
    rejectionReason: null,
    voidedReason: null,
    ...overrides,
  };
}

function state(overrides: Partial<SessionState> = {}, version = 7): SessionState {
  return {
    session: {
      id: SESSION,
      status: 'open',
      version,
      isLocked: false,
      hostParticipantId: RAMI,
      orderingMode: 'diner_with_approval',
      groupOrdering: true,
      openedAt: '2026-12-18T17:00:00.000Z',
      splitMode: 'by_person',
      lbpRateSnapshot: null,
    },
    me: { participantId: RAMI },
    participants: [person(RAMI, 'Rami'), person(NOUR, 'Nour'), person(LINA, 'Lina')],
    items: [],
    rounds: [],
    waiterCalls: [],
    billSummary: null,
    ...overrides,
  };
}

function problem(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  });
}

describe('who sends, and what a send takes', () => {
  it('lets phones send only at an open table where diners order', () => {
    expect(phonesSend(state())).toBe(true);
    const direct = state();
    direct.session.orderingMode = 'diner_direct';
    expect(phonesSend(direct)).toBe(true);
    for (const mode of ['staff_entry', 'browse_only'] as const) {
      const off = state();
      off.session.orderingMode = mode;
      expect(phonesSend(off)).toBe(false);
    }
    const closed = state();
    closed.session.status = 'closed';
    expect(phonesSend(closed)).toBe(false);
  });

  it('knows the host', () => {
    expect(isHost(state())).toBe(true);
    expect(isHost(state({ me: { participantId: NOUR } }))).toBe(false);
  });

  it('"mine" takes only the sender’s own drafts, never a sent line or anyone else’s', () => {
    const mine = item({ lineTotalMinor: 1200 });
    const other = item({ participantId: NOUR });
    const sent = item({ status: 'pending_approval' });
    const plan = sendPlan(state({ items: [other, mine, sent] }), 'mine', NONE);
    expect(plan.owners).toEqual([RAMI]);
    expect(plan.lines).toEqual([mine]);
    expect(plan.totalMinor).toBe(1200);
  });

  it('"all ready" takes the drafts of everyone ready, the sender first, and no one else’s', () => {
    const nours = item({ participantId: NOUR, lineTotalMinor: 450 });
    const linas = item({ participantId: LINA });
    const ramis = item({ lineTotalMinor: 600 });
    const read = state({
      participants: [
        person(RAMI, 'Rami', { isReady: true }),
        person(NOUR, 'Nour', { isReady: true }),
        person(LINA, 'Lina'),
      ],
      items: [nours, linas, ramis],
    });
    const plan = sendPlan(read, 'all_ready', NONE);
    expect(plan.lines).toEqual([ramis, nours]);
    expect(plan.totalMinor).toBe(1050);
  });

  it('"all ready" leaves the host’s own drafts when the host is not ready', () => {
    const nours = item({ participantId: NOUR });
    const ramis = item();
    const read = state({
      participants: [person(RAMI, 'Rami'), person(NOUR, 'Nour', { isReady: true })],
      items: [ramis, nours],
    });
    expect(sendPlan(read, 'all_ready', NONE).lines).toEqual([nours]);
  });

  it('lists re-priced lines and lines that cannot be sent now', () => {
    const repriced = item({ priceChangedFromMinor: 1200, lineTotalMinor: 1300 });
    const off = item();
    const flagged = item({ flags: ['unavailable'] });
    const ok = item();
    const plan = sendPlan(state({ items: [repriced, off, flagged, ok] }), 'mine', {
      itemIds: new Set([off.menuItemId]),
      optionIds: new Set(),
    });
    expect(plan.priceChanged).toEqual([repriced]);
    expect(plan.unavailable).toEqual([off, flagged]);
  });

  it('changes its signature when a line’s choices change, not otherwise', () => {
    const line = item();
    const same = linesSignature([line]);
    expect(linesSignature([{ ...line }])).toBe(same);
    expect(linesSignature([{ ...line, quantity: 2 }])).not.toBe(same);
    expect(linesSignature([{ ...line, optionIds: [uuidv7()] }])).not.toBe(same);
  });
});

describe('the server’s answers', () => {
  it('reads a price change with its lines', async () => {
    const change = {
      itemId: uuidv7(),
      participantId: RAMI,
      name: { en: 'Fattoush' },
      fromMinor: 1200,
      toMinor: 1300,
    };
    const answer = await readRefusal(
      problem(409, { code: 'PRICE_CHANGED', changes: [change], sessionVersion: 9 }),
    );
    expect(answer).toEqual({
      ok: false,
      problem: 'PRICE_CHANGED',
      changes: [change],
      sessionVersion: 9,
    });
    expect(keepsKey(answer)).toBe(false);
  });

  it('names every line that cannot go, by why', async () => {
    const [a, b, c] = [uuidv7(), uuidv7(), uuidv7()];
    for (const status of [409, 422]) {
      const answer = await readRefusal(
        problem(status, {
          code: 'ITEM_UNAVAILABLE',
          itemIds: [a, b, c],
          items: [
            { itemId: a, code: 'ITEM_UNAVAILABLE' },
            { itemId: b, code: 'SCHEDULE_CLOSED' },
            { itemId: c, code: 'OPTION_RULES' },
          ],
        }),
      );
      expect(answer).toEqual({
        ok: false,
        problem: 'LINES',
        lines: [
          { itemId: a, problem: 'unavailable' },
          { itemId: b, problem: 'closed' },
          { itemId: c, problem: 'choices' },
        ],
      });
    }
    expect(lineProblem('QTY_RANGE')).toBe('choices');
  });

  it('reads the wait after a send, from the header first', async () => {
    expect(
      await readRefusal(
        problem(429, { code: 'RATE_LIMITED', retryAfter: 4 }, { 'retry-after': '7' }),
      ),
    ).toEqual({ ok: false, problem: 'RATE_LIMITED', retryAfter: 7 });
    expect(await readRefusal(problem(429, { code: 'RATE_LIMITED', retryAfter: 4 }))).toEqual({
      ok: false,
      problem: 'RATE_LIMITED',
      retryAfter: 4,
    });
  });

  it('gives the other refusals by name', async () => {
    const cases: [number, unknown, string][] = [
      [409, { code: 'NOTHING_TO_SEND' }, 'NOTHING_TO_SEND'],
      [403, { code: 'HOST_ONLY' }, 'HOST_ONLY'],
      [409, { code: 'ORDERING_DISABLED' }, 'ORDERING_DISABLED'],
      [409, { code: 'SESSION_NOT_OPEN' }, 'SESSION_NOT_OPEN'],
      [410, { code: 'SESSION_CLOSED' }, 'SESSION_NOT_OPEN'],
      [403, { code: 'PARTICIPANT_NOT_ACTIVE' }, 'NOT_AT_TABLE'],
      [401, { code: 'PARTICIPANT_TOKEN_REQUIRED' }, 'NOT_AT_TABLE'],
      [500, 'oops', 'FAILED'],
    ];
    for (const [status, body, expected] of cases) {
      const answer = await readRefusal(problem(status, body));
      expect(answer).toEqual({ ok: false, problem: expected });
      expect(keepsKey(answer)).toBe(expected === 'FAILED');
    }
  });
});

describe('the table after an answer', () => {
  it('a send moves the lines out of draft, adds the round and turns ready off', () => {
    const line = item();
    const other = item({ participantId: NOUR });
    const read = state({
      participants: [person(RAMI, 'Rami', { isReady: true }), person(NOUR, 'Nour')],
      items: [line, other],
    });
    const round = {
      id: uuidv7(),
      number: 1,
      status: 'pending_approval' as const,
      submittedAt: '2026-12-18T18:00:00.000Z',
      submittedByParticipantId: null,
      decidedAt: null,
      rejectionReason: null,
    };
    const result: SendRoundResult = {
      session: { ...read.session, version: 8 },
      round,
      items: [{ ...line, status: 'pending_approval', roundId: round.id }],
    };
    const after = withRound(read, result, [RAMI]);
    expect(after.items.map((entry) => entry.status)).toEqual(['pending_approval', 'draft']);
    expect(after.rounds).toEqual([round]);
    expect(after.participants.map((entry) => entry.isReady)).toEqual([false, false]);
    // The same answer twice (a retry with the same key) changes nothing more.
    expect(withRound(after, result, [RAMI])).toEqual(after);
  });

  it('a price change shows the new total, the old one and the flag', () => {
    const line = item({ lineTotalMinor: 1200 });
    const after = withPriceChanges(state({ items: [line] }), [
      { itemId: line.id, participantId: RAMI, name: line.name, fromMinor: 1200, toMinor: 1300 },
    ]);
    expect(after.items[0]).toMatchObject({
      lineTotalMinor: 1300,
      priceChangedFromMinor: 1200,
      flags: ['price_changed'],
    });
  });
});

describe('sendRound', () => {
  function setup(read: SessionState) {
    const store = new SessionStore();
    store.replace(read);
    return store;
  }

  it('posts the mode and the price confirmation with the key, and shows the round at once', async () => {
    const line = item();
    const read = state({ items: [line] });
    const store = setup(read);
    const round = {
      id: uuidv7(),
      number: 3,
      status: 'accepted' as const,
      submittedAt: '2026-12-18T18:00:00.000Z',
      submittedByParticipantId: null,
      decidedAt: null,
      rejectionReason: null,
    };
    const body: SendRoundResult = {
      session: { ...read.session, version: 8 },
      round,
      items: [{ ...line, status: 'accepted', roundId: round.id }],
    };
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status: 201 })),
    );
    const answer = await sendRound(
      {
        apiUrl: API,
        sessionId: SESSION,
        optimistic: (apply) => store.optimistic(apply),
        fetchImpl,
      },
      { mode: 'mine', owners: [RAMI] },
      true,
      'key-1',
    );
    expect(answer.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/${SESSION}/rounds`);
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect((init?.headers as Record<string, string>)['idempotency-key']).toBe('key-1');
    expect(JSON.parse(init?.body as string)).toEqual({ mode: 'mine', confirmPriceChanges: true });
    expect(store.getSnapshot().state?.items[0]?.status).toBe('accepted');
    expect(store.getSnapshot().state?.rounds).toEqual([round]);
  });

  it('shows a price change on the lines until the table’s events come', async () => {
    const line = item({ lineTotalMinor: 1200 });
    const store = setup(state({ items: [line] }));
    const answer = await sendRound(
      {
        apiUrl: API,
        sessionId: SESSION,
        optimistic: (apply) => store.optimistic(apply),
        fetchImpl: () =>
          Promise.resolve(
            problem(409, {
              code: 'PRICE_CHANGED',
              sessionVersion: 8,
              changes: [
                {
                  itemId: line.id,
                  participantId: RAMI,
                  name: line.name,
                  fromMinor: 1200,
                  toMinor: 1300,
                },
              ],
            }),
          ),
      },
      { mode: 'mine', owners: [RAMI] },
      false,
      'key-1',
    );
    expect(answer).toMatchObject({ ok: false, problem: 'PRICE_CHANGED' });
    expect(store.getSnapshot().state?.items[0]).toMatchObject({
      status: 'draft',
      lineTotalMinor: 1300,
      priceChangedFromMinor: 1200,
    });
  });

  it('says offline when nothing answered, and the key is kept for the retry (E11)', async () => {
    const line = item();
    const store = setup(state({ items: [line] }));
    const answer = await sendRound(
      {
        apiUrl: API,
        sessionId: SESSION,
        optimistic: (apply) => store.optimistic(apply),
        fetchImpl: () => Promise.reject(new TypeError('offline')),
      },
      { mode: 'mine', owners: [RAMI] },
      false,
      'key-1',
    );
    expect(answer).toEqual({ ok: false, problem: 'OFFLINE' });
    expect(keepsKey(answer)).toBe(true);
    expect(store.getSnapshot().state?.items).toEqual([line]);
  });

  it('treats an answer it cannot read as a failure to retry with the same key', async () => {
    const store = setup(state());
    const answer = await sendRound(
      {
        apiUrl: API,
        sessionId: SESSION,
        optimistic: (apply) => store.optimistic(apply),
        fetchImpl: () => Promise.resolve(new Response('{"nope":1}', { status: 201 })),
      },
      { mode: 'mine', owners: [RAMI] },
      false,
      'key-1',
    );
    expect(answer).toEqual({ ok: false, problem: 'FAILED' });
    expect(keepsKey(answer)).toBe(true);
  });
});
