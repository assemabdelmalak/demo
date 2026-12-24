import { describe, expect, it, vi } from 'vitest';

import {
  type SessionItemStatus,
  type SessionItemView,
  type SessionState,
  type SessionStateParticipant,
  SessionStore,
  uuidv7,
} from '@radd/shared';

import { setLocked, setReady, withLocked, withReady } from './table-actions';
import {
  announcements,
  billAsked,
  chipOf,
  counts,
  draftCountOf,
  itemCountOf,
  linesOf,
  ordersAlone,
  readiness,
  refusalReason,
  runningTotals,
  sharedWith,
  staffTakesOrders,
  tableGroups,
} from './table-sheet';

const API = 'https://api.test';
const RAMI = uuidv7();
const NOUR = uuidv7();
const LINA = uuidv7();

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
    // Anyone else joined first; the instants are real ones, as the billing engine needs.
    joinedAt: `2026-12-18T17:0${String([RAMI, NOUR, LINA].indexOf(id) + 1)}:00.000Z`,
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
      id: '0193f7a0-0000-7000-8000-000000000001',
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

describe('ordersAlone', () => {
  it('is true only at a table whose session opened with group ordering off', () => {
    expect(ordersAlone(state())).toBe(false);
    expect(ordersAlone(null)).toBe(false);
    const alone = state();
    alone.session.groupOrdering = false;
    expect(ordersAlone(alone)).toBe(true);
  });
});

describe('staffTakesOrders', () => {
  it('is true only at a table whose session opened in staff-entry mode (P4-T13)', () => {
    expect(staffTakesOrders(null)).toBe(false);
    for (const mode of ['diner_with_approval', 'diner_direct', 'browse_only'] as const) {
      const table = state();
      table.session.orderingMode = mode;
      expect(staffTakesOrders(table), mode).toBe(false);
    }
    const entry = state();
    entry.session.orderingMode = 'staff_entry';
    expect(staffTakesOrders(entry)).toBe(true);
    // Each phone on its own and staff-entry together: still the waiter's order.
    entry.session.groupOrdering = false;
    expect(staffTakesOrders(entry)).toBe(true);
  });
});

describe('chipOf and counts', () => {
  it('gives every status one of the six chips, and none to a line taken off', () => {
    const cases: [SessionItemStatus, string | null][] = [
      ['draft', 'draft'],
      ['pending_approval', 'waiting'],
      ['accepted', 'kitchen'],
      ['preparing', 'kitchen'],
      ['ready', 'ready'],
      ['served', 'served'],
      ['rejected', 'notAccepted'],
      ['voided', 'notAccepted'],
      ['removed', null],
    ];
    for (const [status, chip] of cases) expect(chipOf(status)).toBe(chip);
  });

  it('counts only lines still on the order', () => {
    expect(counts({ status: 'draft' })).toBe(true);
    expect(counts({ status: 'served' })).toBe(true);
    expect(counts({ status: 'rejected' })).toBe(false);
    expect(counts({ status: 'voided' })).toBe(false);
    expect(counts({ status: 'removed' })).toBe(false);
  });
});

describe('a person’s lines, count and subtotal', () => {
  const draft = item({ quantity: 2, lineTotalMinor: 1200 });
  const sent = item({ status: 'preparing', lineTotalMinor: 900 });
  const refused = item({ status: 'rejected', lineTotalMinor: 5000 });
  const gone = item({ status: 'removed', lineTotalMinor: 7000 });
  const nours = item({ participantId: NOUR, lineTotalMinor: 800 });
  // Sent before the draft was added, to show drafts come first anyway.
  const read = state({ items: [sent, draft, refused, gone, nours] });

  it('lists drafts first, then sent and refused lines, never one taken off', () => {
    expect(linesOf(read, RAMI).map((entry) => entry.id)).toEqual([draft.id, sent.id, refused.id]);
    expect(linesOf(read, NOUR)).toEqual([nours]);
  });

  it('adds up only what is still on the order, quantities included', () => {
    const totals = runningTotals(read, 'USD');
    expect(totals.get(RAMI)).toBe(2100);
    expect(itemCountOf(read, RAMI)).toBe(3);
    expect(draftCountOf(read, RAMI)).toBe(1);
    expect(totals.get(LINA)).toBe(0);
  });

  it('gives each sharer their exact part of a shared dish, which adds up to its price', () => {
    const hummus = item({
      lineTotalMinor: 601,
      shares: [
        { participantId: RAMI, weight: 1 },
        { participantId: NOUR, weight: 1 },
      ],
    });
    const shared = state({ items: [hummus] });
    // The odd cent goes to who joined first, as on the bill.
    expect(runningTotals(shared, 'USD').get(RAMI)).toBe(301);
    expect(runningTotals(shared, 'USD').get(NOUR)).toBe(300);
    expect(runningTotals(shared, 'USD').get(LINA)).toBe(0);
    expect(sharedWith(shared, NOUR)).toEqual([hummus]);
    expect(sharedWith(shared, RAMI)).toEqual([]);
    expect(sharedWith(shared, LINA)).toEqual([]);
  });

  it('still splits a dish that names someone the table no longer lists', () => {
    const gone = uuidv7();
    const plate = item({
      lineTotalMinor: 900,
      status: 'served',
      shares: [
        { participantId: RAMI, weight: 2 },
        { participantId: gone, weight: 1 },
      ],
    });
    const totals = runningTotals(state({ items: [plate] }), 'USD');
    expect(totals.get(RAMI)).toBe(600);
    expect(totals.get(gone)).toBe(300);
  });
});

describe('billAsked', () => {
  it('is true from the request until staff open the table again', () => {
    expect(billAsked(null)).toBe(false);
    expect(billAsked(state())).toBe(false);
    const asked = state();
    asked.session.status = 'bill_requested';
    expect(billAsked(asked)).toBe(true);
  });
});

describe('readiness', () => {
  it('counts people at the table with a phone', () => {
    const read = state({
      participants: [
        person(RAMI, 'Rami', { isReady: true }),
        person(NOUR, 'Nour', { isReady: true, status: 'left' }),
        person(LINA, 'Lina'),
        person(uuidv7(), 'Guest', { addedByStaff: true, online: false }),
        person(uuidv7(), 'Waiting', { status: 'pending_approval' }),
      ],
    });
    expect(readiness(read)).toEqual({ ready: 1, of: 2 });
  });
});

describe('refusalReason', () => {
  it('reads staff’s reason from the round of a refused line', () => {
    const roundId = uuidv7();
    const read = state({
      rounds: [
        {
          id: roundId,
          number: 1,
          status: 'partially_accepted',
          submittedAt: '2026-12-18T17:10:00.000Z',
          submittedByParticipantId: null,
          decidedAt: '2026-12-18T17:11:00.000Z',
          rejectionReason: '  No more lamb tonight ',
        },
      ],
    });
    const line = { rejectionReason: null };
    expect(refusalReason(read, { ...line, status: 'rejected', roundId })).toBe(
      'No more lamb tonight',
    );
    expect(refusalReason(read, { ...line, status: 'accepted', roundId })).toBeNull();
    expect(refusalReason(read, { ...line, status: 'rejected', roundId: null })).toBeNull();
    expect(refusalReason(read, { ...line, status: 'rejected', roundId: uuidv7() })).toBeNull();
  });

  it('prefers the line’s own reason to its round’s (P4-T08.a)', () => {
    const roundId = uuidv7();
    const read = state({
      rounds: [
        {
          id: roundId,
          number: 1,
          status: 'partially_accepted',
          submittedAt: '2026-12-18T17:10:00.000Z',
          submittedByParticipantId: null,
          decidedAt: '2026-12-18T17:11:00.000Z',
          rejectionReason: 'Kitchen closing',
        },
      ],
    });
    expect(
      refusalReason(read, { status: 'rejected', roundId, rejectionReason: ' Out of lamb ' }),
    ).toBe('Out of lamb');
    expect(refusalReason(read, { status: 'rejected', roundId, rejectionReason: '  ' })).toBe(
      'Kitchen closing',
    );
    expect(
      refusalReason(read, { status: 'accepted', roundId, rejectionReason: 'Out of lamb' }),
    ).toBeNull();
  });
});

describe('tableGroups', () => {
  it('puts this phone’s person first, keeps people who left with dishes, leaves out the waiting', () => {
    const lina = item({ participantId: LINA, status: 'served' });
    const read = state({
      me: { participantId: NOUR },
      participants: [
        person(RAMI, 'Rami'),
        person(NOUR, 'Nour'),
        person(LINA, 'Lina', { status: 'left' }),
        person(uuidv7(), 'Sami', { status: 'left' }),
        person(uuidv7(), 'Waiting', { status: 'pending_approval' }),
      ],
      items: [lina],
    });
    const groups = tableGroups(read, 'USD');
    expect(groups.map((group) => group.person.displayName)).toEqual(['Nour', 'Rami', 'Lina']);
    expect(groups[2]?.lines).toEqual([lina]);
    expect(groups[2]?.subtotalMinor).toBe(600);
  });

  it('lists a shared dish under its owner and under each sharer', () => {
    const hummus = item({
      shares: [
        { participantId: RAMI, weight: 1 },
        { participantId: LINA, weight: 2 },
      ],
    });
    const groups = tableGroups(state({ items: [hummus] }), 'USD');
    const by = Object.fromEntries(groups.map((group) => [group.person.displayName, group]));
    expect(by.Rami?.lines).toEqual([hummus]);
    expect(by.Lina?.shared).toEqual([hummus]);
    expect(by.Nour?.shared).toEqual([]);
    expect(by.Rami?.subtotalMinor).toBe(200);
    expect(by.Lina?.subtotalMinor).toBe(400);
  });
});

describe('announcements', () => {
  it('says nothing on the first read or for another session', () => {
    const read = state();
    expect(announcements(null, read)).toEqual([]);
    const other = state();
    other.session = { ...other.session, id: uuidv7() };
    expect(announcements(read, other)).toEqual([]);
  });

  it('says a status change of one’s own line or a shared one, once per chip', () => {
    const mine = item();
    const shared = item({
      participantId: NOUR,
      shares: [
        { participantId: NOUR, weight: 1 },
        { participantId: RAMI, weight: 1 },
      ],
    });
    const others = item({ participantId: LINA });
    const before = state({ items: [mine, shared, others] });
    const sent = state({
      items: [
        { ...mine, status: 'pending_approval' },
        { ...shared, status: 'accepted' },
        { ...others, status: 'accepted' },
      ],
    });
    expect(announcements(before, sent)).toEqual([
      { kind: 'line', itemId: mine.id, name: mine.name, chip: 'waiting' },
      { kind: 'line', itemId: shared.id, name: shared.name, chip: 'kitchen' },
    ]);
    // Accepted → preparing is still "In the kitchen": nothing new to say.
    const preparing = state({ items: [{ ...shared, status: 'preparing' }] });
    expect(announcements(state({ items: [{ ...shared, status: 'accepted' }] }), preparing)).toEqual(
      [],
    );
    // A new draft, or a draft changed, is not a status change.
    expect(announcements(state(), state({ items: [mine] }))).toEqual([]);
    expect(
      announcements(state({ items: [mine] }), state({ items: [{ ...mine, quantity: 3 }] })),
    ).toEqual([]);
  });

  it('says when others join, leave and say they are ready, but not one’s own ready', () => {
    const before = state({
      participants: [person(RAMI, 'Rami'), person(NOUR, 'Nour'), person(LINA, 'Lina')],
    });
    const sami = uuidv7();
    const after = state({
      participants: [
        person(RAMI, 'Rami', { isReady: true }),
        person(NOUR, 'Nour', { isReady: true }),
        person(LINA, 'Lina', { status: 'left' }),
        person(sami, 'Sami'),
      ],
    });
    expect(announcements(before, after)).toEqual([
      { kind: 'ready', name: 'Nour', ready: true },
      { kind: 'left', name: 'Lina' },
      { kind: 'joined', name: 'Sami' },
    ]);
    const notReady = state({ participants: [person(NOUR, 'Nour')] });
    expect(
      announcements(state({ participants: [person(NOUR, 'Nour', { isReady: true })] }), notReady),
    ).toEqual([{ kind: 'ready', name: 'Nour', ready: false }]);
  });

  it('says when the bill was asked for and when staff opened the table again', () => {
    const open = state();
    const asked = state();
    asked.session.status = 'bill_requested';
    expect(announcements(open, asked)).toEqual([{ kind: 'billAsked' }]);
    expect(announcements(asked, open)).toEqual([{ kind: 'reopened' }]);
    expect(announcements(asked, asked)).toEqual([]);
    const closed = state();
    closed.session.status = 'closed';
    expect(announcements(asked, closed)).toEqual([]);
  });

  it('says someone let in after waiting has joined', () => {
    const before = state({
      participants: [person(RAMI, 'Rami'), person(NOUR, 'Nour', { status: 'pending_approval' })],
    });
    const after = state({ participants: [person(RAMI, 'Rami'), person(NOUR, 'Nour')] });
    expect(announcements(before, after)).toEqual([{ kind: 'joined', name: 'Nour' }]);
  });
});

describe('table actions', () => {
  function setup(read: SessionState) {
    const store = new SessionStore();
    store.replace(read);
    return store;
  }

  it('shows "I’m ready" at once and keeps it at the version the server answered', async () => {
    const read = state();
    const store = setup(read);
    const answer = {
      session: { ...read.session, version: 8 },
      participant: { ...person(RAMI, 'Rami', { isReady: true }) },
      pendingUntil: null,
    };
    let release = () => {};
    const fetchImpl = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(Response.json(answer));
          };
        }),
    );
    const done = setReady(
      {
        apiUrl: API,
        sessionId: read.session.id,
        optimistic: (apply) => store.optimistic(apply),
        fetchImpl,
        newKey: () => 'key-ready',
      },
      true,
    );
    const me = () => store.getSnapshot().state?.participants.find((p) => p.id === RAMI);
    expect(me()?.isReady).toBe(true);
    release();
    await expect(done).resolves.toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/${read.session.id}/participants/me`);
    expect(init).toMatchObject({ method: 'PATCH', credentials: 'include' });
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('key-ready');
    expect(JSON.parse(init?.body as string)).toEqual({ isReady: true });
  });

  it('takes "I’m ready" back when the server refuses', async () => {
    const read = state();
    const store = setup(read);
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ code: 'SESSION_CLOSED' }, { status: 410 })),
    );
    await expect(
      setReady(
        {
          apiUrl: API,
          sessionId: read.session.id,
          optimistic: (apply) => store.optimistic(apply),
          fetchImpl,
        },
        true,
      ),
    ).resolves.toBe(false);
    expect(store.getSnapshot().state?.participants.find((p) => p.id === RAMI)?.isReady).toBe(false);
  });

  it('locks and unlocks the table through its own routes', async () => {
    const read = state();
    const store = setup(read);
    const fetchImpl = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        Response.json({
          ...read.session,
          version: 8,
          isLocked: typeof url === 'string' && url.endsWith('/lock'),
        }),
      ),
    );
    const options = {
      apiUrl: API,
      sessionId: read.session.id,
      optimistic: (apply: (s: SessionState) => SessionState) => store.optimistic(apply),
      fetchImpl,
    };
    await expect(setLocked(options, true)).resolves.toBe(true);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${API}/v1/public/sessions/${read.session.id}/lock`);
    expect(store.getSnapshot().state?.session.isLocked).toBe(true);
    await expect(setLocked(options, false)).resolves.toBe(true);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(
      `${API}/v1/public/sessions/${read.session.id}/unlock`,
    );
    const failing = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')));
    await expect(setLocked({ ...options, fetchImpl: failing }, true)).resolves.toBe(false);
  });

  it('changes only what it is about', () => {
    const read = state();
    expect(withReady(read, true).participants.map((p) => p.isReady)).toEqual([true, false, false]);
    expect(withLocked(read, true).session.isLocked).toBe(true);
    expect(withLocked(read, true).participants).toBe(read.participants);
  });
});
