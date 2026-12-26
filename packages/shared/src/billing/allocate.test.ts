import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { allocate as allocateRows, byJoinOrder, includedTax, percentOf } from './allocate.js';

const NUM_RUNS = 2_000;
const amount = fc.nat({ max: 10 ** 12 });
const bps = fc.nat({ max: 10_000 });
const weights = fc
  .array(fc.nat({ max: 10 ** 10 }), { minLength: 1, maxLength: 20 })
  .filter((list) => list.some((weight) => weight > 0));

/** The parts alone, for rows that are only weights. */
function allocate(value: number, by: readonly number[]): number[] {
  return allocateRows(value, by, (weight) => weight).map(({ part }) => part);
}

function total(list: readonly number[]): number {
  return list.reduce((sum, value) => sum + value, 0);
}

describe('allocate', () => {
  it.each([
    // GO §7.5: the shared hummus, the service, and the equal split.
    [500, [1, 1, 1], [167, 167, 166]],
    [495, [1367, 1617, 1966], [137, 162, 196]],
    [5445, [1, 1, 1], [1815, 1815, 1815]],
    [100, [2, 1], [67, 33]],
    [1, [1, 1, 1], [1, 0, 0]],
    // The largest remainder wins before the join order does.
    [10, [1, 2, 4], [1, 3, 6]],
    [0, [3, 4], [0, 0]],
    [0, [0, 0], [0, 0]],
    [0, [], []],
    [7, [0, 5, 0], [0, 7, 0]],
  ])('splits %i by %j into %j', (value, by, expected) => {
    expect(allocate(value, by)).toEqual(expected);
  });

  it('hands each row back with its part, in the order given', () => {
    const rows = [
      { id: 'rami', weight: 2 },
      { id: 'nour', weight: 1 },
    ];
    expect(allocateRows(100, rows, (row) => row.weight)).toEqual([
      { row: rows[0], part: 67 },
      { row: rows[1], part: 33 },
    ]);
  });

  it('refuses what is not a whole amount or weight, and an amount for nobody', () => {
    expect(() => allocate(1.5, [1])).toThrow(RangeError);
    expect(() => allocate(-1, [1])).toThrow(RangeError);
    expect(() => allocate(1, [0.5])).toThrow(RangeError);
    expect(() => allocate(1, [-1, 2])).toThrow(RangeError);
    expect(() => allocate(1, [])).toThrow(RangeError);
    expect(() => allocate(1, [0, 0])).toThrow(RangeError);
  });

  it('adds up exactly, each part within one unit of the exact share', () => {
    fc.assert(
      fc.property(amount, weights, (value, by) => {
        const parts = allocate(value, by);
        expect(total(parts)).toBe(value);
        const all = by.reduce((sum, weight) => sum + BigInt(weight), 0n);
        parts.forEach((part, index) => {
          const exact = BigInt(value) * BigInt(by[index] ?? 0);
          const diff = BigInt(part) * all - exact;
          expect(diff > -all && diff < all).toBe(true);
          if (by[index] === 0) expect(part).toBe(0);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('never gives someone with more less than someone with less', () => {
    fc.assert(
      fc.property(amount, weights, (value, by) => {
        const parts = allocate(value, by);
        for (const [i, a] of by.entries()) {
          for (const [j, b] of by.entries()) {
            if (a > b) expect(parts[i] ?? 0).toBeGreaterThanOrEqual(parts[j] ?? 0);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('never takes more from anyone than they have, when the amount is not more than all', () => {
    fc.assert(
      fc.property(weights, bps, (by, part) => {
        const parts = allocate(percentOf(total(by), part), by);
        parts.forEach((value, index) => {
          expect(value).toBeLessThanOrEqual(by[index] ?? 0);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('percentOf and includedTax', () => {
  it.each([
    [4_950, 1_000, 495],
    [5, 1_000, 1],
    [4, 1_000, 0],
    [1_234, 10_000, 1_234],
    [1_234, 0, 0],
    [0, 1_100, 0],
  ])('takes a part of %i at %i basis points as %i, a half going up', (value, by, expected) => {
    expect(percentOf(value, by)).toBe(expected);
  });

  it.each([
    [5_445, 1_100, 540],
    [111, 1_100, 11],
    [1_234, 0, 0],
    [0, 1_100, 0],
  ])('finds in %i, at %i basis points included, %i of tax', (value, by, expected) => {
    expect(includedTax(value, by)).toBe(expected);
  });

  it('refuses amounts and rates that are not whole, below 0 or out of range', () => {
    expect(() => percentOf(1.5, 100)).toThrow(RangeError);
    expect(() => percentOf(100, -1)).toThrow(RangeError);
    expect(() => percentOf(Number.MAX_SAFE_INTEGER, 20_000)).toThrow(RangeError);
    expect(() => includedTax(-1, 100)).toThrow(RangeError);
    expect(() => includedTax(100, 0.5)).toThrow(RangeError);
  });

  it('adding the tax to what is left without it gives the amount again', () => {
    fc.assert(
      fc.property(amount, bps, (value, by) => {
        const tax = includedTax(value, by);
        expect(tax).toBeGreaterThanOrEqual(0);
        expect(tax).toBeLessThanOrEqual(value);
        // Rounded once each way, so at most one unit apart.
        expect(Math.abs(percentOf(value - tax, by) - tax)).toBeLessThanOrEqual(1);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('byJoinOrder', () => {
  it('puts who joined first first, ties by ID, comparing instants and not their text', () => {
    const people = [
      { id: 'c', joinedAt: '2026-12-24T20:00:00.000Z' },
      { id: 'b', joinedAt: '2026-12-24T20:00:00.000Z' },
      { id: 'a', joinedAt: '2026-12-24T22:30:00.000Z' },
      // 19:59 UTC, though its text sorts last.
      { id: 'd', joinedAt: '2026-12-24T21:59:00.000+02:00' },
    ];
    expect(byJoinOrder(people).map(({ id }) => id)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('refuses a time it cannot read', () => {
    expect(() => byJoinOrder([{ id: 'a', joinedAt: 'tonight' }])).toThrow(RangeError);
  });
});
