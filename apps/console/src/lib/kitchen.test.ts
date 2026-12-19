import { describe, expect, it } from 'vitest';

import { isReadyAlert, readyCountBySession, type ReadyLine } from './floor';
import {
  canBump,
  isNewKitchenOrder,
  KITCHEN_STATION_KEY,
  type KitchenLine,
  type KitchenTicket,
  nextStatus,
  pickedStation,
  previousStatus,
  readStation,
  ticketReady,
  ticketsForStation,
  timerTone,
  writeStation,
} from './kitchen';

const A = '0199f2a4-5b6c-7d8e-9f01-23456789aaaa';
const B = '0199f2a4-5b6c-7d8e-9f01-23456789bbbb';
const GRILL = '0199f2a4-5b6c-7d8e-9f01-23456789aa01';
const BAR = '0199f2a4-5b6c-7d8e-9f01-23456789aa02';
const NOW = Date.parse('2026-12-19T10:00:00.000Z');

function line(id: string, changes: Partial<KitchenLine> = {}): KitchenLine {
  return {
    id,
    participantId: A,
    name: { en: 'Falafel' },
    variantName: null,
    quantity: 1,
    optionsSnapshot: [],
    removedIngredients: [],
    note: null,
    status: 'accepted',
    statusChangedAt: null,
    personName: 'Rami',
    personColor: 'teal',
    kitchenStationId: null,
    ...changes,
  };
}

function ticket(roundId: string, lines: KitchenLine[]): KitchenTicket {
  return {
    roundId,
    roundNumber: 1,
    sessionId: A,
    tableId: A,
    tableLabel: '5',
    acceptedAt: '2026-12-19T09:55:00.000Z',
    kitchenNote: null,
    lines,
  };
}

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

describe('the kitchen display (P4-T10)', () => {
  it('colours the timer amber from 8 minutes and red from 15', () => {
    const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
    expect(timerTone(ago(0), NOW)).toBe('normal');
    expect(timerTone(ago(7.9), NOW)).toBe('normal');
    expect(timerTone(ago(8), NOW)).toBe('amber');
    expect(timerTone(ago(14.9), NOW)).toBe('amber');
    expect(timerTone(ago(15), NOW)).toBe('red');
    // A tablet whose clock runs behind never shows a negative time.
    expect(timerTone(new Date(NOW + 60_000).toISOString(), NOW)).toBe('normal');
  });

  it('moves a tapped dish on, and an undo back, one step at a time', () => {
    expect(nextStatus('accepted')).toBe('preparing');
    expect(nextStatus('preparing')).toBe('ready');
    expect(nextStatus('ready')).toBeNull();
    expect(previousStatus('ready')).toBe('preparing');
    expect(previousStatus('accepted')).toBeNull();
  });

  it('shows a station only its dishes and keeps every order for "All stations"', () => {
    const board = {
      tickets: [
        ticket(A, [line(A, { kitchenStationId: GRILL }), line(B, { kitchenStationId: BAR })]),
        ticket(B, [line(B, { kitchenStationId: null })]),
      ],
    };
    expect(ticketsForStation(board, null)).toHaveLength(2);
    expect(ticketsForStation(board, GRILL).map((each) => each.lines.map((l) => l.id))).toEqual([
      [A],
    ]);
    expect(ticketsForStation(board, BAR).map((each) => each.roundId)).toEqual([A]);
  });

  it('keeps the tablet’s station only while it is still one of the restaurant’s', () => {
    expect(pickedStation([{ id: GRILL }], GRILL)).toBe(GRILL);
    expect(pickedStation([{ id: GRILL }], BAR)).toBeNull();
    expect(pickedStation([{ id: GRILL }], null)).toBeNull();
    const storage = memoryStorage();
    expect(readStation(storage)).toBeNull();
    writeStation(storage, GRILL);
    expect(storage.getItem(KITCHEN_STATION_KEY)).toBe(GRILL);
    expect(readStation(storage)).toBe(GRILL);
    writeStation(storage, null);
    expect(readStation(storage)).toBeNull();
    expect(readStation(undefined)).toBeNull();
  });

  it('offers "Bump order" until every dish is ready', () => {
    const started = ticket(A, [line(A, { status: 'ready' }), line(B, { status: 'preparing' })]);
    expect(canBump(started)).toBe(true);
    expect(ticketReady(started)).toBe(false);
    const done = ticket(A, [line(A, { status: 'ready' })]);
    expect(canBump(done)).toBe(false);
    expect(ticketReady(done)).toBe(true);
  });

  it('rings for an order that reaches the kitchen, not for one waiting for staff or turned down', () => {
    expect(isNewKitchenOrder('round.submitted', { round: { status: 'accepted' } })).toBe(true);
    expect(isNewKitchenOrder('round.submitted', { round: { status: 'pending_approval' } })).toBe(
      false,
    );
    expect(isNewKitchenOrder('round.decided', { round: { status: 'partially_accepted' } })).toBe(
      true,
    );
    expect(isNewKitchenOrder('round.decided', { round: { status: 'rejected' } })).toBe(false);
    expect(isNewKitchenOrder('item.upserted', { item: { status: 'ready' } })).toBe(false);
    expect(isNewKitchenOrder('round.decided', null)).toBe(false);
  });
});

describe('ready dishes on the floor (P4-T10)', () => {
  it('rings when the kitchen marks a dish ready', () => {
    expect(isReadyAlert('item.upserted', { item: { status: 'ready' } })).toBe(true);
    expect(isReadyAlert('item.upserted', { item: { status: 'preparing' } })).toBe(false);
    expect(isReadyAlert('round.decided', { item: { status: 'ready' } })).toBe(false);
    expect(isReadyAlert('item.upserted', null)).toBe(false);
  });

  it('counts each table’s ready dishes for its tile', () => {
    const ready = (sessionId: string) => ({ sessionId }) as ReadyLine;
    const counts = readyCountBySession([ready(A), ready(B), ready(A)]);
    expect(counts.get(A)).toBe(2);
    expect(counts.get(B)).toBe(1);
  });
});
