import { describe, expect, it } from 'vitest';

import {
  acceptAllBody,
  declineAll,
  decisionBody,
  decisionOutcome,
  FLOOR_EVENTS,
  FLOOR_SOUND_KEY,
  floorSections,
  isBillAsked,
  isLongOpen,
  isNewCall,
  isNewPendingRound,
  lineDetails,
  localized,
  minutesSince,
  missingReasons,
  ownerName,
  type PendingLine,
  type PendingRound,
  pickRestaurant,
  readSoundOn,
  roundTotal,
  senderName,
  startingChoices,
  tileState,
  writeSoundOn,
} from './floor';

const ID = (n: number) => `0199f2a4-5b6c-7d8e-9f01-${String(n).padStart(12, '0')}`;

function line(n: number, changes: Partial<PendingLine> = {}): PendingLine {
  return {
    id: ID(n),
    participantId: ID(100),
    menuItemId: ID(200 + n),
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 400,
    optionsPriceMinor: 0,
    lineTotalMinor: 400,
    name: { en: 'Hummus', ar: 'حمص' },
    variantName: null,
    optionsSnapshot: [],
    removedIngredients: [],
    status: 'pending_approval',
    roundId: ID(50),
    shares: [],
    flags: [],
    priceChangedFromMinor: null,
    rejectionReason: null,
    voidedReason: null,
    ...changes,
  };
}

function round(items: PendingLine[]): PendingRound {
  const person = (id: number, displayName: string) => ({
    id: ID(id),
    displayName,
    color: '#E76F51',
    emoji: null,
    role: 'guest' as const,
    status: 'active' as const,
    isReady: false,
    locale: 'en' as const,
    joinedAt: '2026-12-19T10:00:00.000Z',
    addedByStaff: false,
  });
  return {
    round: {
      id: ID(50),
      number: 2,
      status: 'pending_approval',
      submittedAt: '2026-12-19T10:00:00.000Z',
      submittedByParticipantId: ID(100),
      decidedAt: null,
      rejectionReason: null,
    },
    sessionId: ID(60),
    sessionVersion: 7,
    tableId: ID(70),
    tableLabel: '5',
    groupOrdering: true,
    people: [person(100, 'Rami'), person(101, 'Lina')],
    items,
  };
}

const session = {
  id: ID(60),
  status: 'open' as const,
  version: 3,
  orderingMode: 'diner_with_approval' as const,
  groupOrdering: true,
  isLocked: false,
  openedAt: '2026-12-19T10:00:00.000Z',
  billRequestedAt: null,
  participantCount: 2,
  waitingCount: 0,
  pendingRoundCount: 0,
  oldestPendingAt: null,
  openCallCount: 0,
};

describe('the live floor (P4-T09.a, ADR-064)', () => {
  it('says each tile’s most urgent state', () => {
    expect(tileState({ session: null })).toBe('free');
    expect(tileState({ session })).toBe('seated');
    expect(tileState({ session: { ...session, status: 'bill_requested' } })).toBe('bill');
    // One person's ask at a table where each phone orders on its own, still open (ADR-070).
    const billRequestedAt = '2026-12-24T18:00:00.000Z';
    expect(tileState({ session: { ...session, groupOrdering: false, billRequestedAt } })).toBe(
      'bill',
    );
    expect(tileState({ session: { ...session, pendingRoundCount: 1 } })).toBe('pending');
    expect(tileState({ session: { ...session, pendingRoundCount: 1, openCallCount: 2 } })).toBe(
      'call',
    );
  });

  it('counts whole minutes, never below zero, and flags a table open four hours', () => {
    const at = Date.parse('2026-12-19T10:00:00.000Z');
    expect(minutesSince('2026-12-19T10:00:00.000Z', at + 59_000)).toBe(0);
    expect(minutesSince('2026-12-19T10:00:00.000Z', at + 125_000)).toBe(2);
    expect(minutesSince('2026-12-19T10:00:00.000Z', at - 60_000)).toBe(0);
    expect(isLongOpen(session, at + 4 * 3_600_000 - 1)).toBe(false);
    expect(isLongOpen(session, at + 4 * 3_600_000)).toBe(true);
  });

  it('puts tables under their area in order, and tables of no area last', () => {
    const areas = [
      { id: ID(1), name: { en: 'Indoor' } },
      { id: ID(2), name: { en: 'Terrace' } },
      { id: ID(3), name: { en: 'Empty' } },
    ];
    const table = (label: string, areaId: string | null) => ({
      id: ID(Number(label) + 900),
      label,
      areaId,
      seats: 4,
      session: null,
    });
    const sections = floorSections({
      areas,
      tables: [table('9', ID(2)), table('1', ID(1)), table('20', null), table('2', ID(1))],
    });
    expect(
      sections.map((section) => [section.area?.id ?? null, section.tables.map((t) => t.label)]),
    ).toEqual([
      [ID(1), ['1', '2']],
      [ID(2), ['9']],
      [null, ['20']],
    ]);
  });

  it('names a line, its choices and what it leaves out in the reader’s language', () => {
    const salad = line(1, {
      name: { en: 'Fattoush', ar: 'فتوش' },
      variantName: { en: 'Large' },
      optionsSnapshot: [
        { optionId: ID(3), groupId: ID(4), name: { en: 'Lemon', ar: 'حامض' }, priceDeltaMinor: 0 },
      ],
      removedIngredients: [{ ingredientId: ID(5), name: { en: 'Onion', ar: 'بصل' } }],
    });
    expect(localized(salad.name, 'ar')).toBe('فتوش');
    expect(localized({ en: 'Only English' }, 'ar')).toBe('Only English');
    expect(lineDetails(salad, 'ar')).toEqual(['Large', 'حامض']);
    expect(localized(salad.removedIngredients[0]?.name, 'en')).toBe('Onion');
  });

  it('names the sender and each line’s owner, and adds the round up', () => {
    const r = round([line(1), line(2, { participantId: ID(101), lineTotalMinor: 1200 })]);
    expect(senderName(r)).toBe('Rami');
    expect(ownerName(r, r.items[1] as PendingLine)).toBe('Lina');
    expect(roundTotal(r)).toBe(1600);
    expect(senderName({ ...r, round: { ...r.round, submittedByParticipantId: null } })).toBeNull();
  });

  it('starts a decision with every line accepted, except a sold-out one, declined with its reason', () => {
    const r = round([line(1), line(2, { flags: ['unavailable'] })]);
    const choices = startingChoices(r, 'Sold out');
    expect(choices).toEqual([
      { itemId: ID(1), accept: true, reason: '' },
      { itemId: ID(2), accept: false, reason: 'Sold out' },
    ]);
    expect(decisionOutcome(choices)).toBe('some');
    expect(missingReasons(choices)).toEqual([]);
    expect(decisionBody(choices, '  hurry ')).toEqual({
      decisions: [
        { itemId: ID(1), accept: true },
        { itemId: ID(2), accept: false, reason: 'Sold out' },
      ],
      kitchenNote: 'hurry',
    });
    const all = declineAll(choices, '');
    expect(decisionOutcome(all)).toBe('none');
    expect(missingReasons(all)).toEqual([ID(1), ID(2)]);
    expect(acceptAllBody(r)).toEqual({
      decisions: [
        { itemId: ID(1), accept: true },
        { itemId: ID(2), accept: true },
      ],
    });
    expect(decisionBody([{ itemId: ID(1), accept: true, reason: '' }]).kitchenNote).toBeUndefined();
  });

  it('rings only for a new round waiting for staff', () => {
    expect(isNewPendingRound('round.submitted', { round: { status: 'pending_approval' } })).toBe(
      true,
    );
    expect(isNewPendingRound('round.submitted', { round: { status: 'accepted' } })).toBe(false);
    expect(isNewPendingRound('round.decided', { round: { status: 'pending_approval' } })).toBe(
      false,
    );
    expect(isNewPendingRound('round.submitted', null)).toBe(false);
  });

  it('rings for a new waiter call, not for "On my way" or "Done" (P4-T11)', () => {
    expect(isNewCall('waiter_call.updated', { call: { status: 'open' } })).toBe(true);
    expect(isNewCall('waiter_call.updated', { call: { status: 'acknowledged' } })).toBe(false);
    expect(isNewCall('waiter_call.updated', { call: { status: 'resolved' } })).toBe(false);
    expect(isNewCall('round.submitted', { call: { status: 'open' } })).toBe(false);
    expect(isNewCall('waiter_call.updated', null)).toBe(false);
  });

  it('rings when a table asks for its bill, not when staff ask for it (P5-T03.b)', () => {
    expect(isBillAsked('bill.requested', { participantId: ID(100) })).toBe(true);
    expect(isBillAsked('bill.requested', { participantId: null })).toBe(false);
    expect(isBillAsked('bill.updated', { participantId: ID(100) })).toBe(false);
    expect(isBillAsked('bill.requested', null)).toBe(false);
    expect(FLOOR_EVENTS.has('bill.requested')).toBe(true);
  });

  it('keeps the sound switch per tablet, on by default, and survives a storage that refuses', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    expect(readSoundOn(storage)).toBe(true);
    writeSoundOn(storage, false);
    expect(store.get(FLOOR_SOUND_KEY)).toBe('off');
    expect(readSoundOn(storage)).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readSoundOn(broken)).toBe(true);
    expect(() => {
      writeSoundOn(broken, true);
    }).not.toThrow();
  });

  it('shows the restaurant asked for, else the one used last, else the first', () => {
    const list = [{ id: ID(1) }, { id: ID(2) }];
    expect(pickRestaurant(list, ID(2).toUpperCase(), ID(1))).toBe(ID(2));
    expect(pickRestaurant(list, ID(9), ID(2))).toBe(ID(2));
    expect(pickRestaurant(list, undefined, ID(9))).toBe(ID(1));
    expect(pickRestaurant([], undefined, undefined)).toBeNull();
  });
});
