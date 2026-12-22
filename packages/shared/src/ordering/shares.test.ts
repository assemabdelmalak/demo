import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ERROR_CATALOGUE } from '../errors.js';
import {
  MAX_SHARE_WEIGHT,
  normalizeShares,
  partOfLine,
  sameShares,
  setItemSharesBodySchema,
  shareFraction,
} from './shares.js';

const RAMI = '0190f0a0-0000-7000-8000-000000000001';
const NOUR = '0190f0a0-0000-7000-8000-000000000002';
const LINA = '0190f0a0-0000-7000-8000-000000000003';

describe('shareFraction (GROUP_ORDERING §5.2 display)', () => {
  it.each([
    [1, 2, '½'],
    [1, 3, '⅓'],
    [2, 3, '⅔'],
    [1, 4, '¼'],
    [3, 4, '¾'],
    [2, 5, '⅖'],
    [5, 6, '⅚'],
    [3, 8, '⅜'],
    [2, 4, '½'],
    [4, 6, '⅔'],
    [2, 7, '2/7'],
    [3, 10, '3/10'],
    [7, 20, '7/20'],
    [3, 3, '1'],
  ])('%i of %i reads %s', (weight, total, text) => {
    expect(shareFraction(weight, total).text).toBe(text);
  });

  it('reduces the fraction', () => {
    expect(shareFraction(6, 9)).toEqual({ numerator: 2, denominator: 3, text: '⅔' });
  });

  it('refuses a part that is not a part', () => {
    expect(() => shareFraction(0, 3)).toThrow(RangeError);
    expect(() => shareFraction(4, 3)).toThrow(RangeError);
    expect(() => shareFraction(1.5, 3)).toThrow(RangeError);
  });

  it('always gives a reduced fraction whose value is the weight over the total', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        (w, extra) => {
          const total = w + extra;
          const { numerator, denominator, text } = shareFraction(w, total);
          expect(numerator * total).toBe(w * denominator);
          expect(numerator).toBeLessThanOrEqual(denominator);
          expect(text.length).toBeGreaterThan(0);
          if (denominator > 1 && !text.includes('/')) expect(text).toMatch(/^[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]$/u);
        },
      ),
    );
  });
});

describe('normalizeShares', () => {
  it('keeps an empty split empty: the owner pays it all', () => {
    expect(normalizeShares(RAMI, [])).toEqual({ ok: true, shares: [] });
  });

  it('needs the owner among the sharers', () => {
    expect(
      normalizeShares(RAMI, [
        { participantId: NOUR, weight: 1 },
        { participantId: LINA, weight: 1 },
      ]),
    ).toEqual({ ok: false, code: 'SHARE_OWNER_REQUIRED' });
    expect(ERROR_CATALOGUE.SHARE_OWNER_REQUIRED.status).toBe(422);
  });

  it('treats the owner alone as no split', () => {
    expect(normalizeShares(RAMI, [{ participantId: RAMI, weight: 7 }])).toEqual({
      ok: true,
      shares: [],
    });
  });

  it('orders the sharers and reduces the weights by their common factor', () => {
    expect(
      normalizeShares(RAMI, [
        { participantId: LINA, weight: 4 },
        { participantId: RAMI, weight: 2 },
        { participantId: NOUR, weight: 6 },
      ]),
    ).toEqual({
      ok: true,
      shares: [
        { participantId: RAMI, weight: 1 },
        { participantId: NOUR, weight: 3 },
        { participantId: LINA, weight: 2 },
      ],
    });
  });

  it('stores the same portions the same way, so a repeated save changes nothing', () => {
    const a = normalizeShares(RAMI, [
      { participantId: RAMI, weight: 2 },
      { participantId: NOUR, weight: 2 },
    ]);
    const b = normalizeShares(RAMI, [
      { participantId: NOUR, weight: 1 },
      { participantId: RAMI, weight: 1 },
    ]);
    expect(a.ok && b.ok && sameShares(a.shares, b.shares)).toBe(true);
    const c = normalizeShares(RAMI, [
      { participantId: NOUR, weight: 2 },
      { participantId: RAMI, weight: 1 },
    ]);
    expect(a.ok && c.ok && sameShares(a.shares, c.shares)).toBe(false);
  });
});

describe('partOfLine', () => {
  const line = (shares: { participantId: string; weight: number }[]) => ({
    participantId: RAMI,
    shares,
  });

  it('gives the owner the whole of an unshared line and others nothing', () => {
    expect(partOfLine(line([]), RAMI)?.text).toBe('1');
    expect(partOfLine(line([]), NOUR)).toBeNull();
  });

  it('gives each sharer their fraction (Rami 2, Nour 1 → ⅔ and ⅓)', () => {
    const shared = line([
      { participantId: RAMI, weight: 2 },
      { participantId: NOUR, weight: 1 },
    ]);
    expect(partOfLine(shared, RAMI)?.text).toBe('⅔');
    expect(partOfLine(shared, NOUR)?.text).toBe('⅓');
    expect(partOfLine(shared, LINA)).toBeNull();
  });
});

describe('setItemSharesBodySchema', () => {
  it('takes weights from 1 to 20 and an empty list', () => {
    expect(setItemSharesBodySchema.safeParse({ shares: [] }).success).toBe(true);
    expect(
      setItemSharesBodySchema.safeParse({
        shares: [
          { participantId: RAMI, weight: 1 },
          { participantId: NOUR, weight: MAX_SHARE_WEIGHT },
        ],
      }).success,
    ).toBe(true);
  });

  it.each([0, 21, 1.5, -1])('refuses a weight of %d', (weight) => {
    expect(
      setItemSharesBodySchema.safeParse({ shares: [{ participantId: RAMI, weight }] }).success,
    ).toBe(false);
  });

  it('refuses the same person twice, and anything else in the body', () => {
    expect(
      setItemSharesBodySchema.safeParse({
        shares: [
          { participantId: RAMI, weight: 1 },
          { participantId: RAMI, weight: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(setItemSharesBodySchema.safeParse({ shares: [], price: 1 }).success).toBe(false);
  });
});
