import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { uuidv7 } from './ids.js';
import {
  applySessionEvent,
  normalizeSessionState,
  sessionStateEnded,
  SessionStore,
} from './session-state.js';
import {
  type SessionItemView,
  type SessionRoundView,
  type SessionState,
  type SessionStateParticipant,
} from './sessions.js';

const AT = '2026-12-18T18:00:00.000Z';

function person(
  id: string,
  joinedAt: string,
  overrides: Partial<SessionStateParticipant> = {},
): SessionStateParticipant {
  return {
    id,
    displayName: `P ${id.slice(-4)}`,
    color: '#E4572E',
    emoji: null,
    role: 'guest',
    status: 'active',
    isReady: false,
    locale: 'en',
    joinedAt,
    addedByStaff: false,
    online: true,
    ...overrides,
  };
}

function item(id: string, participantId: string, overrides: Partial<SessionItemView> = {}) {
  return {
    id,
    participantId,
    menuItemId: uuidv7(),
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 650,
    optionsPriceMinor: 0,
    lineTotalMinor: 650,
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
  } satisfies SessionItemView;
}

/** A table with a host and one guest at version 3. */
function table() {
  const sid = uuidv7();
  const host = person(uuidv7(), '2026-12-18T17:00:00.000Z', { role: 'host' });
  const guest = person(uuidv7(), '2026-12-18T17:01:00.000Z');
  const state: SessionState = {
    session: {
      id: sid,
      status: 'open',
      version: 3,
      isLocked: false,
      hostParticipantId: host.id,
      orderingMode: 'diner_with_approval',
      groupOrdering: true,
      openedAt: '2026-12-18T17:00:00.000Z',
      splitMode: 'by_person',
      lbpRateSnapshot: null,
    },
    me: { participantId: guest.id },
    participants: [host, guest],
    items: [],
    rounds: [],
    waiterCalls: [],
    billSummary: null,
  };
  return { sid, host, guest, state };
}

const base = (sid: string, version: number) => ({
  sessionId: sid,
  sessionVersion: version,
  at: AT,
});
const view = ({ online: _online, ...rest }: SessionStateParticipant) => rest;

function applied(result: ReturnType<typeof applySessionEvent>): SessionState {
  if (result.kind !== 'applied') throw new Error(`expected applied, got ${result.kind}`);
  return result.state;
}

describe('applySessionEvent: versions (GROUP_ORDERING §9)', () => {
  it('applies the next version and takes its number', () => {
    const { sid, state } = table();
    const next = applied(
      applySessionEvent(state, 'session.updated', {
        ...base(sid, 4),
        status: 'open',
        isLocked: true,
        hostParticipantId: state.session.hostParticipantId,
      }),
    );
    expect(next.session.isLocked).toBe(true);
    expect(next.session.version).toBe(4);
    expect(state.session.isLocked).toBe(false);
  });

  it('ignores older events, other sessions’ events and the menu’s', () => {
    const { sid, state } = table();
    const lock = { status: 'open', isLocked: true, hostParticipantId: null };
    expect(applySessionEvent(state, 'session.updated', { ...base(sid, 2), ...lock }).kind).toBe(
      'ignored',
    );
    expect(
      applySessionEvent(state, 'session.updated', { ...base(uuidv7(), 4), ...lock }).kind,
    ).toBe('ignored');
    expect(applySessionEvent(state, 'menu.published', { version: 9 }).kind).toBe('ignored');
    expect(applySessionEvent(state, 'session.updated', null).kind).toBe('ignored');
    expect(applySessionEvent(state, 'session.opened', { ...base(sid, 4), tableId: sid }).kind).toBe(
      'ignored',
    );
  });

  it('asks for a re-read on a gap, an unreadable payload or an unknown event', () => {
    const { sid, state } = table();
    const lock = { status: 'open', isLocked: true, hostParticipantId: null };
    expect(applySessionEvent(state, 'session.updated', { ...base(sid, 6), ...lock })).toEqual({
      kind: 'reread',
      reason: 'gap',
    });
    expect(
      applySessionEvent(state, 'session.updated', { ...base(sid, 4), isLocked: 'yes' }),
    ).toEqual({ kind: 'reread', reason: 'unreadable' });
    // An event only a newer server knows.
    expect(applySessionEvent(state, 'session.flagged', { ...base(sid, 4), flag: 'x' })).toEqual({
      kind: 'reread',
      reason: 'unknown',
    });
    // Totals that do not read are never shown: the phone reads the table again.
    expect(applySessionEvent(state, 'bill.updated', { ...base(sid, 4), summary: {} })).toEqual({
      kind: 'reread',
      reason: 'unreadable',
    });
  });

  it('applies every event of one change, all with the same version', () => {
    const { sid, state, host } = table();
    // A newcomer becomes host: their event and the session's carry version 4.
    const newcomer = person(uuidv7(), '2026-12-18T17:05:00.000Z', { role: 'host' });
    const left = applied(
      applySessionEvent(state, 'participant.left', {
        ...base(sid, 4),
        participant: view({ ...host, status: 'left' }),
        reason: 'left',
      }),
    );
    const joined = applied(
      applySessionEvent(left, 'participant.joined', {
        ...base(sid, 5),
        participant: view(newcomer),
      }),
    );
    const hosted = applied(
      applySessionEvent(joined, 'session.updated', {
        ...base(sid, 5),
        status: 'open',
        isLocked: false,
        hostParticipantId: newcomer.id,
      }),
    );
    expect(hosted.session.version).toBe(5);
    expect(hosted.session.hostParticipantId).toBe(newcomer.id);
    // The former host's role follows the session's host, though no event of theirs said so.
    expect(hosted.participants.map((p) => [p.id, p.role, p.status])).toEqual([
      [host.id, 'guest', 'left'],
      [state.me.participantId, 'guest', 'active'],
      [newcomer.id, 'host', 'active'],
    ]);
  });
});

describe('applySessionEvent: each event', () => {
  it('session.updated and session.closed', () => {
    const { sid, state, guest } = table();
    const moved = applied(
      applySessionEvent(state, 'session.updated', {
        ...base(sid, 4),
        status: 'bill_requested',
        isLocked: true,
        hostParticipantId: guest.id,
      }),
    );
    expect(moved.session).toMatchObject({ status: 'bill_requested', isLocked: true });
    expect(moved.participants.find((p) => p.id === guest.id)?.role).toBe('host');
    const closed = applied(
      applySessionEvent(moved, 'session.closed', {
        ...base(sid, 5),
        status: 'closed',
        receiptUrls: [],
      }),
    );
    expect(closed.session.status).toBe('closed');
    // The worker let an idle table go (P4-T12): the phone ends the same way.
    const abandoned = applied(
      applySessionEvent(state, 'session.closed', {
        ...base(sid, 4),
        status: 'abandoned',
        receiptUrls: [],
      }),
    );
    expect(abandoned.session.status).toBe('abandoned');
    expect(sessionStateEnded(abandoned)).toBe(true);
  });

  it('session.transferred keeps the state and takes the version (P4-T09.b, E14)', () => {
    const { sid, state } = table();
    const moved = applied(
      applySessionEvent(state, 'session.transferred', {
        ...base(sid, 4),
        fromTableId: uuidv7(),
        tableId: uuidv7(),
        tableLabel: '7',
      }),
    );
    expect(moved.session).toEqual({ ...state.session, version: 4 });
    expect(moved.items).toEqual(state.items);
  });

  it('participant.joined, join_requested and updated add or change a person, in join order', () => {
    const { sid, state, guest } = table();
    const early = person(uuidv7(), '2026-12-18T16:59:00.000Z');
    const waiting = person(uuidv7(), '2026-12-18T17:10:00.000Z', { status: 'pending_approval' });
    let next = applied(
      applySessionEvent(state, 'participant.join_requested', {
        ...base(sid, 4),
        participant: view(waiting),
      }),
    );
    next = applied(
      applySessionEvent(next, 'participant.joined', { ...base(sid, 5), participant: view(early) }),
    );
    next = applied(
      applySessionEvent(next, 'participant.updated', {
        ...base(sid, 6),
        participant: view({ ...guest, displayName: 'Rami 🌶', isReady: true }),
      }),
    );
    expect(next.participants.map((p) => p.id)).toEqual([
      early.id,
      state.participants[0]?.id,
      guest.id,
      waiting.id,
    ]);
    expect(next.participants.find((p) => p.id === guest.id)).toMatchObject({
      displayName: 'Rami 🌶',
      isReady: true,
      online: true,
    });
    expect(next.participants.find((p) => p.id === waiting.id)?.status).toBe('pending_approval');
  });

  it('keeps who is online as read, and counts a staff-added guest as away', () => {
    const { sid, state, guest } = table();
    const away = {
      ...state,
      participants: state.participants.map((p) => ({ ...p, online: false })),
    };
    const next = applied(
      applySessionEvent(away, 'participant.updated', {
        ...base(sid, 4),
        participant: view({ ...guest, isReady: true }),
      }),
    );
    expect(next.participants.find((p) => p.id === guest.id)?.online).toBe(false);
    const teta = person(uuidv7(), '2026-12-18T17:20:00.000Z', { addedByStaff: true });
    const withTeta = applied(
      applySessionEvent(next, 'participant.joined', { ...base(sid, 5), participant: view(teta) }),
    );
    expect(withTeta.participants.find((p) => p.id === teta.id)?.online).toBe(false);
  });

  it('participant.left keeps someone who left and drops someone turned away or removed', () => {
    const { sid, state, guest, host } = table();
    const left = applied(
      applySessionEvent(state, 'participant.left', {
        ...base(sid, 4),
        participant: view({ ...guest, status: 'left' }),
        reason: 'left',
      }),
    );
    expect(left.participants.find((p) => p.id === guest.id)?.status).toBe('left');
    const removed = applied(
      applySessionEvent(left, 'participant.left', {
        ...base(sid, 5),
        participant: view({ ...guest, status: 'removed' }),
        reason: 'removed',
      }),
    );
    expect(removed.participants.map((p) => p.id)).toEqual([host.id]);
  });

  it('item.upserted and item.removed keep the lines in the order they were added', () => {
    const { sid, state, guest, host } = table();
    const first = item(uuidv7(), guest.id);
    const second = item(uuidv7(), host.id);
    let next = applied(
      applySessionEvent(state, 'item.upserted', { ...base(sid, 4), item: second }),
    );
    next = applied(applySessionEvent(next, 'item.upserted', { ...base(sid, 5), item: first }));
    expect(next.items.map((i) => i.id)).toEqual([first.id, second.id]);
    next = applied(
      applySessionEvent(next, 'item.upserted', {
        ...base(sid, 6),
        item: {
          ...first,
          quantity: 3,
          lineTotalMinor: 1950,
          shares: [{ participantId: host.id, weight: 1 }],
        },
      }),
    );
    expect(next.items[0]).toMatchObject({ quantity: 3, lineTotalMinor: 1950 });
    next = applied(
      applySessionEvent(next, 'item.upserted', {
        ...base(sid, 7),
        item: { ...second, status: 'removed' },
      }),
    );
    expect(next.items.map((i) => i.id)).toEqual([first.id]);
    next = applied(applySessionEvent(next, 'item.removed', { ...base(sid, 8), itemId: first.id }));
    expect(next.items).toEqual([]);
  });

  it('round.submitted and round.decided bring the round and its lines', () => {
    const { sid, state, guest } = table();
    const line = item(uuidv7(), guest.id);
    const withLine = applied(
      applySessionEvent(state, 'item.upserted', { ...base(sid, 4), item: line }),
    );
    const round: SessionRoundView = {
      id: uuidv7(),
      number: 1,
      status: 'pending_approval',
      submittedAt: AT,
      submittedByParticipantId: null,
      decidedAt: null,
      rejectionReason: null,
    };
    const sent = applied(
      applySessionEvent(withLine, 'round.submitted', {
        ...base(sid, 5),
        round,
        items: [{ ...line, status: 'pending_approval', roundId: round.id }],
      }),
    );
    expect(sent.rounds).toEqual([round]);
    expect(sent.items[0]).toMatchObject({ status: 'pending_approval', roundId: round.id });
    const decided = applied(
      applySessionEvent(sent, 'round.decided', {
        ...base(sid, 6),
        round: { ...round, status: 'rejected', decidedAt: AT, rejectionReason: 'Kitchen closed' },
        items: [{ ...line, status: 'rejected', roundId: round.id }],
      }),
    );
    expect(decided.rounds[0]).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Kitchen closed',
    });
    expect(decided.items[0]?.status).toBe('rejected');
  });

  it('waiter_call.updated adds or changes a call', () => {
    const { sid, state } = table();
    const call = {
      id: uuidv7(),
      type: 'water',
      status: 'open',
      participantId: null,
      createdAt: AT,
      acknowledgedAt: null,
    } as const;
    const made = applied(
      applySessionEvent(state, 'waiter_call.updated', { ...base(sid, 4), call }),
    );
    const acked = applied(
      applySessionEvent(made, 'waiter_call.updated', {
        ...base(sid, 5),
        call: { ...call, status: 'acknowledged', acknowledgedAt: AT },
      }),
    );
    expect(acked.waiterCalls).toEqual([{ ...call, status: 'acknowledged', acknowledgedAt: AT }]);
  });
});

describe('bill.updated (P5-T02.a, ADR-070)', () => {
  it('shows the new totals, the split and the locked rate', () => {
    const { sid, state } = table();
    const summary = { totalMinor: 5445, paidMinor: 0, dueMinor: 5445, currency: 'USD' };
    const asked = applied(
      applySessionEvent(state, 'bill.updated', {
        ...base(sid, 4),
        summary,
        splitMode: 'equal',
        lbpRateSnapshot: 89_500,
      }),
    );
    expect(asked.billSummary).toEqual(summary);
    expect(asked.session).toEqual({
      ...state.session,
      version: 4,
      splitMode: 'equal',
      lbpRateSnapshot: 89_500,
    });
    // The last dish voided and the table reopened: nothing on the bill, no locked rate.
    const reopened = applied(
      applySessionEvent(asked, 'bill.updated', {
        ...base(sid, 5),
        summary: null,
        splitMode: 'by_person',
        lbpRateSnapshot: null,
      }),
    );
    expect(reopened).toEqual({ ...state, session: { ...state.session, version: 5 } });
  });
});

describe('payment.recorded and payment.voided (P5-T03.a, ADR-072)', () => {
  it('keep the state for the bill.updated that follows, and hold nothing of staff’s', () => {
    const { sid, state } = table();
    const payment = {
      id: uuidv7(),
      method: 'whish',
      amountMinor: 1_500,
      allocations: [{ participantId: uuidv7(), amountMinor: 1_500 }],
      payerParticipantId: null,
      recordedAt: AT,
    };
    for (const type of ['payment.recorded', 'payment.voided']) {
      const heard = applied(applySessionEvent(state, type, { ...base(sid, 4), payment }));
      expect(heard).toEqual({ ...state, session: { ...state.session, version: 4 } });
      for (const secret of [{ externalReference: 'WHISH-1' }, { tipMinor: 100 }]) {
        expect(
          applySessionEvent(state, type, { ...base(sid, 4), payment: { ...payment, ...secret } }),
        ).toEqual({ kind: 'reread', reason: 'unreadable' });
      }
    }
  });
});

describe('SessionStore (ADR-061)', () => {
  it('holds nothing until the first read, then one snapshot object per change', () => {
    const { sid, state } = table();
    const store = new SessionStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.getSnapshot()).toEqual({ state: null, confirmed: null, ended: false, pending: 0 });
    expect(store.receive('session.updated', { payload: base(sid, 4) })).toBe('ignored');

    store.replace(state);
    const first = store.getSnapshot();
    expect(first.state?.session.version).toBe(3);
    expect(store.getSnapshot()).toBe(first);
    expect(listener).toHaveBeenCalledOnce();

    expect(
      store.receive('session.updated', {
        payload: { ...base(sid, 4), status: 'open', isLocked: true, hostParticipantId: null },
      }),
    ).toBe('applied');
    expect(store.getSnapshot()).not.toBe(first);
    expect(store.version).toBe(4);
    unsubscribe();
  });

  it('asks the feed to read again when it cannot follow, and ignores an older read', () => {
    const { sid, state } = table();
    const onReread = vi.fn();
    const store = new SessionStore({ onReread });
    store.replace(state);
    expect(store.receive('item.removed', { payload: { ...base(sid, 9), itemId: sid } })).toBe(
      'reread',
    );
    expect(onReread).toHaveBeenCalledWith('gap');
    const later = { ...state, session: { ...state.session, version: 9, isLocked: true } };
    store.replace(later);
    store.replace(state);
    expect(store.getSnapshot().state?.session).toMatchObject({ version: 9, isLocked: true });
  });

  it('shows an own change at once and keeps it until the state reaches its version', () => {
    const { sid, state, guest } = table();
    const store = new SessionStore();
    store.replace(state);
    const ready = (s: SessionState) => ({
      ...s,
      participants: s.participants.map((p) => (p.id === guest.id ? { ...p, isReady: true } : p)),
    });
    const change = store.optimistic(ready);
    const mine = () => store.getSnapshot().state?.participants.find((p) => p.id === guest.id);
    expect(mine()?.isReady).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ pending: 1 });
    expect(
      store.getSnapshot().confirmed?.participants.find((p) => p.id === guest.id)?.isReady,
    ).toBe(false);

    // The server answered with version 5; an unrelated event at 4 must not undo the change.
    change.confirm(5);
    store.receive('session.updated', {
      payload: {
        ...base(sid, 4),
        status: 'open',
        isLocked: true,
        hostParticipantId: state.session.hostParticipantId,
      },
    });
    expect(mine()?.isReady).toBe(true);
    expect(store.getSnapshot().pending).toBe(1);

    store.receive('participant.updated', {
      payload: { ...base(sid, 5), participant: view({ ...guest, isReady: true }) },
    });
    expect(mine()?.isReady).toBe(true);
    expect(store.getSnapshot().pending).toBe(0);
  });

  it('takes an own change back when the server refuses it', () => {
    const { state, guest } = table();
    const store = new SessionStore();
    store.replace(state);
    const change = store.optimistic((s) => ({
      ...s,
      participants: s.participants.map((p) => (p.id === guest.id ? { ...p, displayName: 'X' } : p)),
    }));
    change.cancel();
    change.cancel();
    change.confirm(9);
    expect(
      store.getSnapshot().state?.participants.find((p) => p.id === guest.id)?.displayName,
    ).not.toBe('X');
    expect(store.getSnapshot().pending).toBe(0);
  });

  it('settles own changes a read covers', () => {
    const { state } = table();
    const store = new SessionStore();
    store.replace(state);
    store.optimistic((s) => s).confirm(4);
    expect(store.getSnapshot().pending).toBe(1);
    store.replace({ ...state, session: { ...state.session, version: 4 } });
    expect(store.getSnapshot().pending).toBe(0);
  });

  it('says when the phone is no longer at the table', () => {
    const { sid, state, guest } = table();
    const store = new SessionStore();
    store.replace(state);
    expect(store.getSnapshot().ended).toBe(false);
    store.receive('participant.left', {
      payload: {
        ...base(sid, 4),
        participant: view({ ...guest, status: 'removed' }),
        reason: 'removed',
      },
    });
    expect(store.getSnapshot().ended).toBe(true);

    const closed = new SessionStore();
    closed.replace(state);
    closed.receive('session.closed', {
      payload: { ...base(sid, 4), status: 'closed', receiptUrls: [] },
    });
    expect(closed.getSnapshot().ended).toBe(true);

    const stopped = new SessionStore();
    stopped.replace(state);
    stopped.optimistic((s) => s);
    stopped.end();
    expect(stopped.getSnapshot()).toMatchObject({ ended: true, pending: 0 });
    expect(
      stopped.receive('session.closed', {
        payload: { ...base(sid, 4), status: 'closed', receiptUrls: [] },
      }),
    ).toBe('ignored');
  });
});

/**
 * A model of the server: random changes to a table, each written straight into the state (not
 * through the reducers) with the events it sends. A phone that applies the events, whatever
 * else arrives (repeats, old events), holds what a fresh read would show.
 */
describe('the store follows any sequence of changes (fuzz)', () => {
  type Op =
    | { kind: 'rename'; who: number; name: string }
    | { kind: 'ready'; who: number }
    | { kind: 'lock' }
    | { kind: 'join'; at: number }
    | { kind: 'leave'; who: number }
    | { kind: 'add'; who: number }
    | { kind: 'edit'; line: number; quantity: number }
    | { kind: 'drop'; line: number };

  const op: fc.Arbitrary<Op> = fc.oneof(
    fc.record({
      kind: fc.constant('rename' as const),
      who: fc.nat(30),
      name: fc.string({ minLength: 1, maxLength: 24 }),
    }),
    fc.record({ kind: fc.constant('ready' as const), who: fc.nat(30) }),
    fc.record({ kind: fc.constant('lock' as const) }),
    fc.record({ kind: fc.constant('join' as const), at: fc.nat(1_000_000) }),
    fc.record({ kind: fc.constant('leave' as const), who: fc.nat(30) }),
    fc.record({ kind: fc.constant('add' as const), who: fc.nat(30) }),
    fc.record({
      kind: fc.constant('edit' as const),
      line: fc.nat(30),
      quantity: fc.integer({ min: 1, max: 20 }),
    }),
    fc.record({ kind: fc.constant('drop' as const), line: fc.nat(30) }),
  );

  type Sent = { type: string; payload: Record<string, unknown> };

  /** Applies one change to the server's state; returns the events it sends. */
  function serve(server: SessionState, change: Op): { state: SessionState; events: Sent[] } {
    const version = server.session.version + 1;
    const sid = server.session.id;
    const b = base(sid, version);
    const active = server.participants.filter((p) => p.status === 'active');
    const pick = <T>(list: T[], n: number) => list[n % list.length];
    const session = { ...server.session, version };
    switch (change.kind) {
      case 'rename':
      case 'ready': {
        const who = pick(active, change.who);
        if (!who) return { state: server, events: [] };
        const next =
          change.kind === 'rename'
            ? { ...who, displayName: change.name }
            : { ...who, isReady: !who.isReady };
        return {
          state: {
            ...server,
            session,
            participants: server.participants.map((p) => (p.id === who.id ? next : p)),
          },
          events: [{ type: 'participant.updated', payload: { ...b, participant: view(next) } }],
        };
      }
      case 'lock': {
        const next = { ...session, isLocked: !session.isLocked };
        return {
          state: { ...server, session: next },
          events: [
            {
              type: 'session.updated',
              payload: {
                ...b,
                status: next.status,
                isLocked: next.isLocked,
                hostParticipantId: next.hostParticipantId,
              },
            },
          ],
        };
      }
      case 'join': {
        const joinedAt = new Date(Date.parse('2026-12-18T17:00:00.000Z') + change.at).toISOString();
        const hostGone = !active.some((p) => p.id === session.hostParticipantId);
        const newcomer = person(uuidv7(), joinedAt, { role: hostGone ? 'host' : 'guest' });
        const participants = server.participants
          .map((p) => (hostGone && p.role === 'host' ? { ...p, role: 'guest' as const } : p))
          .concat(newcomer);
        const events: Sent[] = [
          { type: 'participant.joined', payload: { ...b, participant: view(newcomer) } },
        ];
        const next = hostGone ? { ...session, hostParticipantId: newcomer.id } : session;
        if (hostGone) {
          events.push({
            type: 'session.updated',
            payload: {
              ...b,
              status: next.status,
              isLocked: next.isLocked,
              hostParticipantId: newcomer.id,
            },
          });
        }
        return { state: { ...server, session: next, participants }, events };
      }
      case 'leave': {
        // Anyone but this phone may leave.
        const who = pick(
          active.filter((p) => p.id !== server.me.participantId),
          change.who,
        );
        if (!who) return { state: server, events: [] };
        const gone = { ...who, status: 'left' as const };
        return {
          state: {
            ...server,
            session,
            participants: server.participants.map((p) => (p.id === who.id ? gone : p)),
          },
          events: [
            {
              type: 'participant.left',
              payload: { ...b, participant: view(gone), reason: 'left' },
            },
          ],
        };
      }
      case 'add': {
        const who = pick(active, change.who);
        if (!who) return { state: server, events: [] };
        const line = item(uuidv7(), who.id);
        return {
          state: { ...server, session, items: [...server.items, line] },
          events: [{ type: 'item.upserted', payload: { ...b, item: line } }],
        };
      }
      case 'edit': {
        const line = pick(server.items, change.line);
        if (!line) return { state: server, events: [] };
        const next = { ...line, quantity: change.quantity, lineTotalMinor: 650 * change.quantity };
        return {
          state: {
            ...server,
            session,
            items: server.items.map((i) => (i.id === line.id ? next : i)),
          },
          events: [{ type: 'item.upserted', payload: { ...b, item: next } }],
        };
      }
      case 'drop': {
        const line = pick(server.items, change.line);
        if (!line) return { state: server, events: [] };
        return {
          state: { ...server, session, items: server.items.filter((i) => i.id !== line.id) },
          events: [{ type: 'item.removed', payload: { ...b, itemId: line.id } }],
        };
      }
    }
  }

  const withoutPresence = (state: SessionState) => ({
    ...state,
    participants: state.participants.map(view),
  });

  it('ends equal to the server, with repeats and old events delivered too', () => {
    fc.assert(
      fc.property(
        fc.array(op, { maxLength: 60 }),
        fc.array(fc.nat(10), { maxLength: 60 }),
        (ops, noise) => {
          const { state } = table();
          let server = normalizeSessionState(state);
          const phone = new SessionStore();
          phone.replace(server);
          const delivered: Sent[] = [];
          for (const [index, change] of ops.entries()) {
            const served = serve(server, change);
            server = served.state;
            for (const event of served.events) {
              phone.receive(event.type, { payload: event.payload });
              delivered.push(event);
            }
            // Sometimes an event arrives again, or an old one arrives late: nothing changes.
            const replay = noise[index];
            const again = replay === undefined ? undefined : delivered.at(-1 - replay);
            if (again && Number(again.payload.sessionVersion) < server.session.version) {
              phone.receive(again.type, { payload: again.payload });
            }
          }
          const shown = phone.getSnapshot().state;
          expect(shown && withoutPresence(shown)).toEqual(
            withoutPresence(normalizeSessionState(server)),
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});
