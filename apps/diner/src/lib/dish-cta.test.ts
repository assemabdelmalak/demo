import { describe, expect, it } from 'vitest';

import { ORDERING_MODES, type OrderingMode } from '@radd/shared';

import {
  dishCta,
  type DishCtaInput,
  type DinerSeat,
  PHASE_3_FEATURES,
  PHASE_4_FEATURES,
} from './dish-cta';
import { type DishState } from './menu-availability';

const ON = { ordering: true, assistant: true };
const ORDERING_ONLY = { ordering: true, assistant: false };
const ASSISTANT_ONLY = { ordering: false, assistant: true };
const JOINED: DinerSeat = { kind: 'table', joined: true };
const NOT_JOINED: DinerSeat = { kind: 'table', joined: false };
const NO_TABLE: DinerSeat = { kind: 'noTable' };

const cta = (input: Partial<DishCtaInput>) =>
  dishCta({
    orderingMode: 'diner_with_approval',
    seat: JOINED,
    dishState: 'available',
    features: ON,
    ...input,
  }).kind;

describe('dishCta', () => {
  it('offers to add when joined where diners order, and to join before that (UX §6.3)', () => {
    expect(cta({})).toBe('add');
    expect(cta({ orderingMode: 'diner_direct' })).toBe('add');
    expect(cta({ seat: NOT_JOINED })).toBe('join');
  });

  it('offers to ask where a diner cannot order: browse-only, staff entry, no table', () => {
    expect(cta({ orderingMode: 'browse_only' })).toBe('ask');
    expect(cta({ orderingMode: 'staff_entry', seat: NOT_JOINED })).toBe('ask');
    expect(cta({ seat: NO_TABLE })).toBe('ask');
  });

  it('never offers to add or join for a dish that cannot be ordered now', () => {
    expect(cta({ dishState: 'soldOut' })).toBe('ask');
    expect(cta({ dishState: 'closed', seat: NOT_JOINED })).toBe('ask');
    expect(cta({ dishState: 'soldOut', features: ORDERING_ONLY })).toBe('none');
  });

  it('shows no button for what a later phase has not switched on', () => {
    expect(cta({ features: ASSISTANT_ONLY })).toBe('ask');
    expect(cta({ seat: NOT_JOINED, features: ASSISTANT_ONLY })).toBe('ask');
    expect(cta({ orderingMode: 'browse_only', features: ORDERING_ONLY })).toBe('none');
  });

  // Every case there is: 4 modes × 3 seats × 3 dish states × 4 feature sets.
  const SEATS: DinerSeat[] = [NO_TABLE, NOT_JOINED, JOINED];
  const STATES: DishState[] = ['available', 'soldOut', 'closed'];
  const FEATURES = [PHASE_3_FEATURES, ORDERING_ONLY, ASSISTANT_ONLY, ON];
  const every: DishCtaInput[] = ORDERING_MODES.flatMap((orderingMode: OrderingMode) =>
    SEATS.flatMap((seat) =>
      STATES.flatMap((dishState) =>
        FEATURES.map((features) => ({ orderingMode, seat, dishState, features })),
      ),
    ),
  );

  it('shows no button at all in Phase 3, whatever the diner and the dish', () => {
    for (const input of every.filter((each) => each.features === PHASE_3_FEATURES)) {
      expect(dishCta(input)).toEqual({ kind: 'none' });
    }
  });

  it('in Phase 4, offers only to join or add at a table where diners order, never to ask', () => {
    const phase4 = (input: Partial<DishCtaInput>) => cta({ features: PHASE_4_FEATURES, ...input });
    expect(phase4({ seat: NOT_JOINED })).toBe('join');
    expect(phase4({})).toBe('add');
    expect(phase4({ seat: NOT_JOINED, dishState: 'soldOut' })).toBe('none');
    expect(phase4({ seat: NO_TABLE })).toBe('none');
    expect(phase4({ orderingMode: 'staff_entry', seat: NOT_JOINED })).toBe('none');
    expect(phase4({ orderingMode: 'browse_only', seat: NOT_JOINED })).toBe('none');
  });

  it('only ever offers to add or join a dish that is available, at a table where diners order', () => {
    expect(every).toHaveLength(144);
    for (const input of every) {
      const { kind } = dishCta(input);
      if (kind === 'add' || kind === 'join') {
        expect(input.dishState).toBe('available');
        expect(input.seat.kind).toBe('table');
        expect(['diner_with_approval', 'diner_direct']).toContain(input.orderingMode);
        expect(input.features.ordering).toBe(true);
      }
      if (kind === 'ask') expect(input.features.assistant).toBe(true);
    }
  });
});
