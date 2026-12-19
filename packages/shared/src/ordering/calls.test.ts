import { describe, expect, it } from 'vitest';

import {
  DINER_CALL_TYPES,
  floorCallSchema,
  GUEST_DISPLAY_NAMES,
  guestDisplayName,
  isGuestDisplayName,
  isOpenCall,
  nextCallStatus,
  tableWaiterCallBodySchema,
  waiterCallBodySchema,
} from './calls.js';
import { liveFloorSchema } from './floor.js';

describe('waiter calls (P4-T11, ADR-065)', () => {
  it('offers the waiter, water, the bill and allergy help, in that order', () => {
    expect(DINER_CALL_TYPES).toEqual(['call_waiter', 'water', 'request_bill', 'allergy_help']);
  });

  it('takes a kind and an optional note of up to 140 characters', () => {
    expect(waiterCallBodySchema.parse({ type: 'water' })).toEqual({ type: 'water' });
    expect(waiterCallBodySchema.parse({ type: 'other', note: '  a high chair  ' })).toEqual({
      type: 'other',
      note: 'a high chair',
    });
    expect(waiterCallBodySchema.safeParse({ type: 'water', note: 'x'.repeat(141) }).success).toBe(
      false,
    );
    expect(waiterCallBodySchema.safeParse({ type: 'dance' }).success).toBe(false);
    expect(waiterCallBodySchema.safeParse({ type: 'water', extra: 1 }).success).toBe(false);
  });

  it('needs the language when the phone has not joined', () => {
    expect(tableWaiterCallBodySchema.safeParse({ type: 'water' }).success).toBe(false);
    expect(tableWaiterCallBodySchema.parse({ type: 'water', locale: 'ar' })).toEqual({
      type: 'water',
      locale: 'ar',
    });
  });

  it('names a silent guest in the phone’s language and knows the name again', () => {
    expect(guestDisplayName('en')).toBe('Guest');
    expect(guestDisplayName('ar')).toBe('ضيف');
    for (const name of Object.values(GUEST_DISPLAY_NAMES))
      expect(isGuestDisplayName(name)).toBe(true);
    expect(isGuestDisplayName('Rami')).toBe(false);
    expect(isGuestDisplayName('guest')).toBe(false);
  });

  it('counts open and acknowledged calls as still waiting', () => {
    expect(isOpenCall({ status: 'open' })).toBe(true);
    expect(isOpenCall({ status: 'acknowledged' })).toBe(true);
    expect(isOpenCall({ status: 'resolved' })).toBe(false);
    expect(isOpenCall({ status: 'cancelled' })).toBe(false);
  });

  it('moves a call on: on the way from open, done from either; repeats change nothing', () => {
    expect(nextCallStatus('open', 'ack')).toBe('acknowledged');
    expect(nextCallStatus('acknowledged', 'ack')).toBeNull();
    expect(nextCallStatus('resolved', 'ack')).toBe(false);
    expect(nextCallStatus('open', 'resolve')).toBe('resolved');
    expect(nextCallStatus('acknowledged', 'resolve')).toBe('resolved');
    expect(nextCallStatus('resolved', 'resolve')).toBeNull();
    expect(nextCallStatus('cancelled', 'ack')).toBe(false);
    expect(nextCallStatus('cancelled', 'resolve')).toBe(false);
  });

  it('lists calls on the floor with their table and caller', () => {
    const call = {
      call: {
        id: '0190a000-0000-7000-8000-000000000011',
        type: 'water',
        status: 'open',
        participantId: null,
        createdAt: '2026-12-19T10:00:00.000Z',
        acknowledgedAt: null,
      },
      sessionId: '0190a000-0000-7000-8000-000000000012',
      tableId: '0190a000-0000-7000-8000-000000000013',
      tableLabel: '5',
      personName: null,
      note: null,
    };
    expect(floorCallSchema.parse(call)).toEqual(call);
    expect(liveFloorSchema.shape.calls.parse([call])).toEqual([call]);
  });
});
