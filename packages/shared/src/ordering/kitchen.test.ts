import { describe, expect, it } from 'vitest';

import {
  boardForStation,
  bumpRoundBodySchema,
  isKitchenStatus,
  type KitchenBoard,
  type KitchenLine,
  kitchenMoveAllowed,
  kitchenStatusBodySchema,
  kitchenTimerTone,
  nextKitchenStatus,
  previousKitchenStatus,
  ticketReady,
} from './kitchen.js';

const A = '0199f2a4-5b6c-7d8e-9f01-23456789aaaa';
const B = '0199f2a4-5b6c-7d8e-9f01-23456789bbbb';
const GRILL = '0199f2a4-5b6c-7d8e-9f01-23456789aa01';
const BAR = '0199f2a4-5b6c-7d8e-9f01-23456789bba1';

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

describe('the kitchen display (P4-T10, ADR-064)', () => {
  it('moves a tapped dish forward and an undo back, never past ready or before accepted', () => {
    expect(nextKitchenStatus('accepted')).toBe('preparing');
    expect(nextKitchenStatus('preparing')).toBe('ready');
    expect(nextKitchenStatus('ready')).toBeNull();
    expect(previousKitchenStatus('ready')).toBe('preparing');
    expect(previousKitchenStatus('preparing')).toBe('accepted');
    expect(previousKitchenStatus('accepted')).toBeNull();
  });

  it('lets the kitchen move a dish only between its own statuses', () => {
    expect(isKitchenStatus('preparing')).toBe(true);
    expect(isKitchenStatus('served')).toBe(false);
    expect(kitchenMoveAllowed('accepted', 'ready')).toBe(true);
    expect(kitchenMoveAllowed('ready', 'preparing')).toBe(true);
    expect(kitchenMoveAllowed('ready', 'ready')).toBe(false);
    expect(kitchenMoveAllowed('ready', 'served')).toBe(false);
    expect(kitchenMoveAllowed('pending_approval', 'preparing')).toBe(false);
    expect(kitchenMoveAllowed('voided', 'ready')).toBe(false);
  });

  it('turns the timer amber at 8 minutes and red at 15', () => {
    expect(kitchenTimerTone(0)).toBe('normal');
    expect(kitchenTimerTone(7)).toBe('normal');
    expect(kitchenTimerTone(8)).toBe('amber');
    expect(kitchenTimerTone(14)).toBe('amber');
    expect(kitchenTimerTone(15)).toBe('red');
    expect(kitchenTimerTone(90)).toBe('red');
  });

  it('checks the bodies', () => {
    expect(kitchenStatusBodySchema.safeParse({ from: 'accepted', to: 'preparing' }).success).toBe(
      true,
    );
    expect(kitchenStatusBodySchema.safeParse({ from: 'ready', to: 'ready' }).success).toBe(false);
    expect(kitchenStatusBodySchema.safeParse({ from: 'ready', to: 'served' }).success).toBe(false);
    expect(kitchenStatusBodySchema.safeParse({ to: 'ready' }).success).toBe(false);
    expect(bumpRoundBodySchema.safeParse({}).success).toBe(true);
    expect(bumpRoundBodySchema.safeParse({ stationId: null }).success).toBe(true);
    expect(bumpRoundBodySchema.safeParse({ stationId: 'grill' }).success).toBe(false);
  });

  it('shows a station only its own dishes, and leaves out orders with none', () => {
    const board: KitchenBoard = {
      at: '2026-12-19T10:00:00.000Z',
      stations: [],
      tickets: [
        {
          roundId: A,
          roundNumber: 1,
          sessionId: A,
          tableId: A,
          tableLabel: '5',
          acceptedAt: '2026-12-19T09:50:00.000Z',
          kitchenNote: null,
          lines: [line(A, { kitchenStationId: GRILL }), line(B, { kitchenStationId: BAR })],
        },
        {
          roundId: B,
          roundNumber: 2,
          sessionId: A,
          tableId: A,
          tableLabel: '5',
          acceptedAt: '2026-12-19T09:55:00.000Z',
          kitchenNote: null,
          lines: [line(B, { kitchenStationId: null })],
        },
      ],
    };
    expect(boardForStation(board, null)).toHaveLength(2);
    const grill = boardForStation(board, GRILL);
    expect(grill).toHaveLength(1);
    expect(grill[0]?.lines.map((each) => each.id)).toEqual([A]);
    expect(boardForStation(board, BAR)[0]?.lines.map((each) => each.id)).toEqual([B]);
  });

  it('calls an order ready only when every dish on it is', () => {
    expect(
      ticketReady({ lines: [line(A, { status: 'ready' }), line(B, { status: 'ready' })] }),
    ).toBe(true);
    expect(
      ticketReady({ lines: [line(A, { status: 'ready' }), line(B, { status: 'preparing' })] }),
    ).toBe(false);
  });
});
