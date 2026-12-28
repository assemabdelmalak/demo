import { describe, expect, it } from 'vitest';

import { measure } from './bars.js';
import { type Counts, NO_COUNTS } from './score.js';

const counts = (change: Partial<Counts>): Counts => ({ ...NO_COUNTS, ...change });
const perfect = counts({ dishes: 200, found: 200, pricesRight: 200 });
const missed = (clean: Counts, difficult: Counts) =>
  measure({ clean, difficult })
    .filter(({ met }) => !met)
    .map(({ name }) => name);

describe('measure (ADR-081)', () => {
  it('is met by a perfect reading', () => {
    expect(missed(perfect, perfect)).toEqual([]);
    expect(measure({ clean: perfect, difficult: perfect })).toHaveLength(5);
  });

  it('holds each bar at its exact edge', () => {
    // 380 of 400 is 95%; 98% of 200 is 196; 90% is 180; 1% is 2.
    const edge = counts({ dishes: 200, found: 190, pricesRight: 187 });
    expect(missed(edge, edge)).toEqual([]);
    expect(missed(edge, { ...edge, found: 189, pricesRight: 180 })).toEqual(['Dishes found']);
    expect(missed({ ...perfect, pricesRight: 195 }, perfect)).toEqual([
      'Prices right, clean menus',
    ]);
    expect(missed(perfect, { ...perfect, pricesRight: 179 })).toEqual([
      'Prices right, difficult menus',
    ]);
    expect(missed(perfect, { ...perfect, silent: 2 })).toEqual([]);
    expect(missed(perfect, { ...perfect, silent: 3 })).toEqual([
      'Wrong prices without a flag, difficult menus',
    ]);
  });

  it('allows not one wrong price without a flag on a clean menu', () => {
    expect(missed({ ...perfect, silent: 1 }, perfect)).toEqual([
      'Wrong prices without a flag, clean menus',
    ]);
  });

  it('leaves out a group nobody read, and passes nothing when there is nothing', () => {
    expect(measure({ clean: perfect, difficult: NO_COUNTS })).toHaveLength(3);
    expect(missed(NO_COUNTS, NO_COUNTS)).toEqual(['Dishes found']);
  });
});
