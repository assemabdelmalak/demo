import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { LBP_ROUNDING_MODES, LBP_ROUNDING_STEPS, MAX_LBP_RATE } from '../dto/restaurants.js';
import { LOCALES } from '../i18n.js';
import {
  type CurrencyDisplay,
  formatPrice,
  lbpToUsd,
  roundStep,
  secondaryAmount,
  toSecondary,
} from './exchange.js';
import { formatLbpRate, MAX_PRICE_MINOR } from './money.js';

const usd = fc.integer({ min: -MAX_PRICE_MINOR.USD, max: MAX_PRICE_MINOR.USD });
const lbp = fc.integer({ min: -MAX_PRICE_MINOR.LBP, max: MAX_PRICE_MINOR.LBP });
const rate = fc.integer({ min: 1, max: MAX_LBP_RATE });
const step = fc.constantFrom(...LBP_ROUNDING_STEPS);
const mode = fc.constantFrom(...LBP_ROUNDING_MODES);
const amount = fc.integer({ min: -(10 ** 12), max: 10 ** 12 });

const USD_MENU: CurrencyDisplay = {
  base: 'USD',
  showSecondary: true,
  rounding: { step: 5_000, mode: 'nearest' },
};
const LBP_MENU: CurrencyDisplay = {
  base: 'LBP',
  showSecondary: true,
  rounding: { step: 5_000, mode: 'up' },
};

describe('the plan’s acceptance examples (P3-T03)', () => {
  it('shows USD 650 as $6.50', () => {
    expect(formatPrice(650, { ...USD_MENU, showSecondary: false }, 89_500, 'en')).toEqual({
      primary: '$6.50',
      secondary: null,
    });
  });

  it('shows $6.50 at 89,500 with step 5,000 nearest as 580,000 LBP, and ل.ل. in Arabic', () => {
    // 6.50 × 89,500 = 581,750, which rounds to 580,000.
    expect(formatPrice(650, USD_MENU, 89_500, 'en')).toEqual({
      primary: '$6.50',
      secondary: '580,000 LBP',
    });
    expect(formatPrice(650, USD_MENU, 89_500, 'ar')).toEqual({
      primary: '$6.50',
      secondary: '580,000 ل.ل.',
    });
  });
});

describe('roundStep', () => {
  it.each([
    [581_750, 5_000, 'nearest', 580_000],
    [582_500, 5_000, 'nearest', 585_000],
    [582_499, 5_000, 'nearest', 580_000],
    [581_750, 5_000, 'up', 585_000],
    [580_000, 5_000, 'up', 580_000],
    [580_001, 1_000, 'up', 581_000],
    [499, 1_000, 'nearest', 0],
    [500, 1_000, 'nearest', 1_000],
    [0, 10_000, 'up', 0],
    [-581_750, 5_000, 'nearest', -580_000],
    [-582_500, 5_000, 'nearest', -580_000],
    [-581_750, 5_000, 'up', -580_000],
    [123_456, 0, 'up', 123_456],
  ] as const)('rounds %i to step %i (%s) as %i', (value, s, m, expected) => {
    expect(roundStep(value, s, m)).toBe(expected);
  });

  it('refuses anything that is not a whole amount or a whole, non-negative step', () => {
    expect(() => roundStep(1.5, 1_000, 'nearest')).toThrow(RangeError);
    expect(() => roundStep(Number.NaN, 1_000, 'nearest')).toThrow(RangeError);
    expect(() => roundStep(1_000, -1_000, 'nearest')).toThrow(RangeError);
    expect(() => roundStep(1_000, 0.5, 'up')).toThrow(RangeError);
    expect(() => roundStep(Number.MAX_SAFE_INTEGER, 10_000, 'up')).toThrow(RangeError);
  });

  it('gives a multiple of the step, within the rounding mode’s reach', () => {
    fc.assert(
      fc.property(amount, step, mode, (value, s, m) => {
        const rounded = roundStep(value, s, m);
        expect(Number.isSafeInteger(rounded)).toBe(true);
        if (s === 0) {
          expect(rounded).toBe(value);
          return;
        }
        expect(rounded % s === 0).toBe(true);
        const diff = rounded - value;
        if (m === 'up') {
          expect(diff).toBeGreaterThanOrEqual(0);
          expect(diff).toBeLessThan(s);
        } else {
          expect(2 * diff).toBeGreaterThan(-s);
          expect(2 * diff).toBeLessThanOrEqual(s);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('changes nothing the second time (idempotent)', () => {
    fc.assert(
      fc.property(amount, step, mode, (value, s, m) => {
        const once = roundStep(value, s, m);
        expect(roundStep(once, s, m)).toBe(once);
      }),
      { numRuns: 2000 },
    );
  });

  it('never puts a larger amount below a smaller one (monotonic)', () => {
    fc.assert(
      fc.property(amount, amount, step, mode, (a, b, s, m) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        expect(roundStep(low, s, m)).toBeLessThanOrEqual(roundStep(high, s, m));
      }),
      { numRuns: 2000 },
    );
  });
});

describe('toSecondary', () => {
  it.each([
    [650, 89_500, 5_000, 'nearest', 580_000],
    [650, 89_500, 5_000, 'up', 585_000],
    [650, 89_500, 1_000, 'nearest', 582_000],
    [650, 89_500, 0, 'nearest', 581_750],
    [1, 89_500, 0, 'nearest', 895],
    [1, 89_501, 0, 'nearest', 895],
    [1, 89_550, 0, 'nearest', 896],
    [1, 89_501, 0, 'up', 896],
    [0, 89_500, 10_000, 'up', 0],
    [-125, 89_500, 5_000, 'nearest', -110_000],
    [MAX_PRICE_MINOR.USD, MAX_LBP_RATE, 10_000, 'up', 1_000_000_000_000],
  ] as const)('turns %i cents at %i per $1, step %i %s, into %i LBP', (cents, r, s, m, lbp) => {
    expect(toSecondary(cents, r, s, m)).toBe(lbp);
  });

  it('rounds once, from the exact amount, not to pounds first', () => {
    // 1 cent at 149,950 is 1,499.5 LBP: rounding to pounds first gives 1,500, then 2,000 at
    // step 1,000 "nearest"; from the exact amount it is 1,000.
    expect(toSecondary(1, 149_950, 1_000, 'nearest')).toBe(1_000);
  });

  it('refuses anything but whole cents, a positive whole rate and a valid step', () => {
    expect(() => toSecondary(6.5, 89_500, 5_000, 'nearest')).toThrow(RangeError);
    expect(() => toSecondary(650, 0, 5_000, 'nearest')).toThrow(RangeError);
    expect(() => toSecondary(650, 89_500.5, 5_000, 'nearest')).toThrow(RangeError);
    expect(() => toSecondary(650, 89_500, -5_000, 'nearest')).toThrow(RangeError);
    expect(() => toSecondary(Number.MAX_SAFE_INTEGER, MAX_LBP_RATE, 0, 'up')).toThrow(RangeError);
  });

  it('stays within the rounding mode’s reach of the exact amount, as a whole multiple', () => {
    fc.assert(
      fc.property(usd, rate, step, mode, (cents, r, s, m) => {
        const pounds = toSecondary(cents, r, s, m);
        expect(Number.isSafeInteger(pounds)).toBe(true);
        const unit = s === 0 ? 1 : s;
        expect(pounds % unit === 0).toBe(true);
        // Compare in hundredths of a pound, exactly.
        const diff = BigInt(pounds) * 100n - BigInt(cents) * BigInt(r);
        const reach = BigInt(unit) * 100n;
        if (m === 'up') {
          expect(diff >= 0n && diff < reach).toBe(true);
        } else {
          expect(2n * diff > -reach && 2n * diff <= reach).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('never shows a dearer dish as cheaper (monotonic in the price and the rate)', () => {
    fc.assert(
      fc.property(usd, usd, rate, step, mode, (a, b, r, s, m) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        expect(toSecondary(low, r, s, m)).toBeLessThanOrEqual(toSecondary(high, r, s, m));
      }),
      { numRuns: 2000 },
    );
    fc.assert(
      fc.property(fc.nat({ max: MAX_PRICE_MINOR.USD }), rate, rate, step, mode, (c, a, b, s, m) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        expect(toSecondary(c, low, s, m)).toBeLessThanOrEqual(toSecondary(c, high, s, m));
      }),
      { numRuns: 2000 },
    );
  });

  it('is already rounded: rounding the result again changes nothing', () => {
    fc.assert(
      fc.property(usd, rate, step, mode, (cents, r, s, m) => {
        const pounds = toSecondary(cents, r, s, m);
        expect(roundStep(pounds, s, m)).toBe(pounds);
      }),
      { numRuns: 2000 },
    );
  });
});

describe('lbpToUsd', () => {
  it.each([
    [580_000, 89_500, 648],
    [581_750, 89_500, 650],
    [447, 89_500, 0],
    [448, 89_500, 1],
    [895, 89_500, 1],
    [-581_750, 89_500, -650],
    [0, 1, 0],
  ])('turns %i LBP at %i per $1 into %i cents', (pounds, r, cents) => {
    expect(lbpToUsd(pounds, r)).toBe(cents);
  });

  it('refuses anything but whole pounds and a positive whole rate', () => {
    expect(() => lbpToUsd(1.5, 89_500)).toThrow(RangeError);
    expect(() => lbpToUsd(1_000, -1)).toThrow(RangeError);
  });

  it('is within half a cent of the exact amount and monotonic', () => {
    fc.assert(
      fc.property(lbp, lbp, rate, (a, b, r) => {
        const cents = lbpToUsd(a, r);
        expect(Number.isSafeInteger(cents)).toBe(true);
        const diff = BigInt(cents) * BigInt(r) - BigInt(a) * 100n;
        expect(2n * diff > -BigInt(r) && 2n * diff <= BigInt(r)).toBe(true);
        const [low, high] = a <= b ? [a, b] : [b, a];
        expect(lbpToUsd(low, r)).toBeLessThanOrEqual(lbpToUsd(high, r));
      }),
      { numRuns: 2000 },
    );
  });
});

describe('secondaryAmount and formatPrice', () => {
  it('shows pounds under dollars, and dollars under pounds', () => {
    expect(secondaryAmount(650, USD_MENU, 89_500)).toEqual({ currency: 'LBP', minor: 580_000 });
    expect(secondaryAmount(580_000, LBP_MENU, 89_500)).toEqual({ currency: 'USD', minor: 648 });
    expect(formatPrice(580_000, LBP_MENU, 89_500, 'ar')).toEqual({
      primary: '580,000 ل.ل.',
      secondary: '$6.48',
    });
  });

  it('shows the base price alone when the restaurant hides the other currency', () => {
    expect(secondaryAmount(650, { ...USD_MENU, showSecondary: false }, 89_500)).toBeNull();
  });

  it('shows the base price alone when the rate is not known, never a guess', () => {
    expect(secondaryAmount(650, USD_MENU, null)).toBeNull();
    expect(formatPrice(650, USD_MENU, null, 'en')).toEqual({ primary: '$6.50', secondary: null });
  });

  it('writes Western digits only, in every language', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: MAX_PRICE_MINOR.USD }),
        rate,
        step,
        mode,
        fc.constantFrom(...LOCALES),
        (cents, r, s, m, locale) => {
          const { primary, secondary } = formatPrice(
            cents,
            { base: 'USD', showSecondary: true, rounding: { step: s, mode: m } },
            r,
            locale,
          );
          expect(`${primary} ${secondary ?? ''}`).not.toMatch(/[٠-٩۰-۹]/);
          expect(secondary).not.toMatch(/\d\.\d/);
        },
      ),
    );
  });
});

describe('formatLbpRate', () => {
  it('groups the rate with Western digits and no symbol', () => {
    expect(formatLbpRate(89_500)).toBe('89,500');
    expect(formatLbpRate(1)).toBe('1');
    expect(formatLbpRate(MAX_LBP_RATE)).toBe('10,000,000');
  });

  it('refuses what is not a rate', () => {
    expect(() => formatLbpRate(0)).toThrow(RangeError);
    expect(() => formatLbpRate(89_500.5)).toThrow(RangeError);
  });
});
