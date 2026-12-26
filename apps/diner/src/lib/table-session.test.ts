import { describe, expect, it, vi } from 'vitest';

import { type SessionState, SessionStore, uuidv7 } from '@radd/shared';

import { applyTableRead, connectionEnded, readTableState } from './table-session';

function state(
  overrides: Partial<SessionState['session']> = {},
  meStatus: SessionState['participants'][number]['status'] = 'active',
) {
  const me = uuidv7();
  return {
    session: {
      id: uuidv7(),
      status: 'open',
      version: 7,
      isLocked: false,
      hostParticipantId: me,
      orderingMode: 'diner_with_approval',
      groupOrdering: true,
      openedAt: '2026-12-18T17:00:00.000Z',
      splitMode: 'by_person',
      lbpRateSnapshot: null,
      ...overrides,
    },
    me: { participantId: me },
    participants: [
      {
        id: me,
        displayName: 'Rami',
        color: '#E4572E',
        emoji: null,
        role: 'host',
        status: meStatus,
        isReady: false,
        locale: 'en',
        joinedAt: '2026-12-18T17:00:00.000Z',
        addedByStaff: false,
        online: true,
      },
    ],
    items: [],
    rounds: [],
    waiterCalls: [],
    billSummary: null,
  } satisfies SessionState;
}

const answer = (status: number, body: unknown = {}) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));

describe('readTableState', () => {
  it('reads the state with the phone’s cookies and checks it', async () => {
    const read = state();
    const fetchImpl = answer(200, read);
    await expect(readTableState('https://api.test', read.session.id, fetchImpl)).resolves.toEqual({
      kind: 'state',
      state: read,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://api.test/v1/public/sessions/${read.session.id}/state`,
      expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
    );
  });

  it.each([401, 403, 410])('says the phone is gone on %i', async (status) => {
    await expect(readTableState('https://api.test', uuidv7(), answer(status))).resolves.toEqual({
      kind: 'gone',
    });
  });

  it('throws on a passing failure or an unreadable answer, so the feed tries again', async () => {
    await expect(readTableState('https://api.test', uuidv7(), answer(503))).rejects.toThrow('503');
    await expect(
      readTableState('https://api.test', uuidv7(), answer(200, { session: 'no' })),
    ).rejects.toThrow('could not be read');
  });
});

describe('applyTableRead', () => {
  it('replaces the store’s state and answers the version read', () => {
    const store = new SessionStore();
    const read = state();
    expect(applyTableRead(store, { kind: 'state', state: read })).toBe(7);
    expect(store.getSnapshot()).toMatchObject({ ended: false, state: { session: { version: 7 } } });
  });

  it('ends the feed when the session closed, the phone left or the read refused', () => {
    for (const read of [state({ status: 'closed' }), state({}, 'left')]) {
      const store = new SessionStore();
      expect(applyTableRead(store, { kind: 'state', state: read })).toBeNull();
      expect(store.getSnapshot().ended).toBe(true);
    }
    const store = new SessionStore();
    expect(applyTableRead(store, { kind: 'gone' })).toBeNull();
    expect(store.getSnapshot().ended).toBe(true);
  });
});

describe('connectionEnded', () => {
  it.each(['SESSION_CLOSED', 'PARTICIPANT_NOT_ACTIVE', 'PARTICIPANT_TOKEN_REQUIRED'])(
    'a connection refused with %s means the phone is no longer at the table',
    (code) => {
      expect(connectionEnded({ state: 'refused', code })).toBe(true);
    },
  );

  it('nor is it once the channel ended', () => {
    expect(connectionEnded({ state: 'ended' })).toBe(true);
  });

  it.each(['RATE_LIMITED', 'UNAVAILABLE', 'DEVICE_REQUIRED', 'PARTICIPANT_PENDING'])(
    'refused with %s, it may still be there',
    (code) => {
      expect(connectionEnded({ state: 'refused', code })).toBe(false);
    },
  );

  it.each(['connecting', 'live', 'reconnecting'] as const)('nothing ended while %s', (state) => {
    expect(connectionEnded({ state })).toBe(false);
  });
});
