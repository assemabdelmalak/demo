import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CURRENCIES, type Currency } from '../enums.js';
import { LOCALES } from '../i18n.js';
import {
  CURRENCY_DECIMALS,
  formatMoney,
  MAX_PRICE_MINOR,
  moneyInputValue,
  parseMoney,
  sumMinor,
  westernDigits,
} from './money.js';

const ok = (minor: number) => ({ ok: true, minor });
const fail = (error: string) => ({ ok: false, error });

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const toArabicIndic = (text: string) => text.replace(/\d/g, (d) => ARABIC_INDIC[Number(d)] ?? d);

const currency = fc.constantFrom(...CURRENCIES);
const priceIn = (c: Currency) => fc.integer({ min: 0, max: MAX_PRICE_MINOR[c] });
const signedIn = (c: Currency) => fc.integer({ min: -MAX_PRICE_MINOR[c], max: MAX_PRICE_MINOR[c] });

describe('parseMoney', () => {
  it.each([
    ['6.50', 650],
    ['6.5', 650],
    ['6', 600],
    ['6.', 600],
    ['.5', 50],
    ['0', 0],
    ['0.00', 0],
    ['$6.50', 650],
    ['6.50$', 650],
    ['US$ 6.50', 650],
    ['6.50 USD', 650],
    ['  6.50  ', 650],
    ['1,250.00', 125_000],
    ['1,250', 125_000],
    ['1 250.5', 125_050],
    ['6,50', 650],
    ['6,5', 650],
    ['1234,50', 123_450],
    ['١٢٫٥', 1250],
    ['٦٫٥٠', 650],
    ['۶.۵', 650],
    ['١٬٢٥٠', 125_000],
    ['007.25', 725],
    ['100000', 10_000_000],
  ])('reads %j in dollars as %i cents', (text, minor) => {
    expect(parseMoney(text, 'USD')).toEqual(ok(minor));
  });

  it.each([
    ['580000', 580_000],
    ['580,000', 580_000],
    ['580 000', 580_000],
    ['580,000 LBP', 580_000],
    ['580,000 ل.ل.', 580_000],
    ['ل.ل. 580,000', 580_000],
    ['580,000 L.L.', 580_000],
    ['٥٨٠٬٠٠٠ ل.ل', 580_000],
    ['5000ll', 5000],
  ])('reads %j in pounds as %i', (text, minor) => {
    expect(parseMoney(text, 'LBP')).toEqual(ok(minor));
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['abc', 'invalid'],
    ['.', 'invalid'],
    ['6.50.1', 'invalid'],
    ['1,2,3', 'invalid'],
    ['12,3456', 'invalid'],
    ['1,234,5', 'invalid'],
    ['6.505', 'too_precise'],
    ['6.500', 'too_precise'],
    ['-6.50', 'negative'],
    ['−6.50', 'negative'],
    ['+6.50', 'invalid'],
    ['6.50 LBP', 'invalid'],
    ['$', 'invalid'],
    ['100000.01', 'too_large'],
    ['9999999999999999', 'too_large'],
  ])('refuses %j in dollars (%s)', (text, error) => {
    expect(parseMoney(text, 'USD')).toEqual(fail(error));
  });

  it.each([
    ['580.000', 'too_precise'],
    ['6,50', 'too_precise'],
    ['580,000.5', 'too_precise'],
    ['$5', 'invalid'],
    ['1000000001', 'too_large'],
  ])('refuses %j in pounds (%s), never guessing a smaller amount', (text, error) => {
    expect(parseMoney(text, 'LBP')).toEqual(fail(error));
  });

  it('reads signs only when asked to, for price changes', () => {
    expect(parseMoney('-1.25', 'USD', { signed: true })).toEqual(ok(-125));
    expect(parseMoney('−1.25', 'USD', { signed: true })).toEqual(ok(-125));
    expect(parseMoney('+1.25', 'USD', { signed: true })).toEqual(ok(125));
    expect(parseMoney('-$1.25', 'USD', { signed: true })).toEqual(ok(-125));
    expect(parseMoney('-0', 'USD', { signed: true })).toEqual(ok(0));
    expect(parseMoney('-', 'USD', { signed: true })).toEqual(fail('invalid'));
    expect(parseMoney('-100000.01', 'USD', { signed: true })).toEqual(fail('too_large'));
  });

  it('always gives a whole number of minor units', () => {
    fc.assert(
      fc.property(currency, fc.string(), (c, text) => {
        const result = parseMoney(text, c, { signed: true });
        if (result.ok) {
          expect(Number.isSafeInteger(result.minor)).toBe(true);
          expect(Math.abs(result.minor)).toBeLessThanOrEqual(MAX_PRICE_MINOR[c]);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('never reads a price below zero unless signed', () => {
    fc.assert(
      fc.property(currency, fc.string(), (c, text) => {
        const result = parseMoney(text, c);
        if (result.ok) expect(result.minor).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 2000 },
    );
  });

  it('reads back what an owner edits', () => {
    fc.assert(
      fc.property(
        currency.chain((c) => fc.tuple(fc.constant(c), signedIn(c))),
        ([c, minor]) => {
          expect(parseMoney(moneyInputValue(minor, c), c, { signed: true })).toEqual(ok(minor));
        },
      ),
    );
  });

  it('reads back what menus show, in every language', () => {
    fc.assert(
      fc.property(
        currency.chain((c) => fc.tuple(fc.constant(c), priceIn(c))),
        fc.constantFrom(...LOCALES),
        ([c, minor], locale) => {
          expect(parseMoney(formatMoney(minor, c, locale), c)).toEqual(ok(minor));
        },
      ),
    );
  });

  it('reads Arabic-Indic digits exactly as Western ones', () => {
    fc.assert(
      fc.property(
        currency.chain((c) => fc.tuple(fc.constant(c), priceIn(c))),
        ([c, minor]) => {
          const text = formatMoney(minor, c, 'en');
          expect(parseMoney(toArabicIndic(text), c)).toEqual(parseMoney(text, c));
        },
      ),
    );
  });

  it('keeps the order of amounts', () => {
    fc.assert(
      fc.property(
        currency.chain((c) => fc.tuple(fc.constant(c), priceIn(c), priceIn(c))),
        ([c, a, b]) => {
          const pa = parseMoney(moneyInputValue(a, c), c);
          const pb = parseMoney(moneyInputValue(b, c), c);
          if (!pa.ok || !pb.ok) throw new Error('round trip failed');
          expect(Math.sign(pa.minor - pb.minor)).toBe(Math.sign(a - b));
        },
      ),
    );
  });
});

describe('formatMoney', () => {
  it.each([
    [650, 'USD', 'en', '$6.50'],
    [650, 'USD', 'ar', '$6.50'],
    [5, 'USD', 'en', '$0.05'],
    [0, 'USD', 'fr', '$0.00'],
    [125_000, 'USD', 'en', '$1,250.00'],
    [-125, 'USD', 'en', '-$1.25'],
    [580_000, 'LBP', 'en', '580,000 LBP'],
    [580_000, 'LBP', 'fr', '580,000 LBP'],
    [580_000, 'LBP', 'ar', '580,000 ل.ل.'],
    [999, 'LBP', 'en', '999 LBP'],
    [-5000, 'LBP', 'en', '-5,000 LBP'],
  ] as const)('shows %i %s in %s as %j', (minor, c, locale, text) => {
    expect(formatMoney(minor, c, locale)).toBe(text);
  });

  it('refuses anything that is not a whole number of minor units', () => {
    expect(() => formatMoney(6.5, 'USD', 'en')).toThrow(RangeError);
    expect(() => formatMoney(Number.NaN, 'LBP', 'en')).toThrow(RangeError);
    expect(() => moneyInputValue(2 ** 53, 'USD')).toThrow(RangeError);
  });

  it('uses Western digits only, in every language', () => {
    fc.assert(
      fc.property(
        currency.chain((c) => fc.tuple(fc.constant(c), signedIn(c))),
        fc.constantFrom(...LOCALES),
        ([c, minor], locale) => {
          expect(formatMoney(minor, c, locale)).not.toMatch(/[٠-٩۰-۹]/);
        },
      ),
    );
  });

  it('shows exactly the currency decimals', () => {
    fc.assert(
      fc.property(
        currency.chain((c) => fc.tuple(fc.constant(c), priceIn(c))),
        ([c, minor]) => {
          const fraction = /\.(\d+)/.exec(formatMoney(minor, c, 'en'))?.[1] ?? '';
          expect(fraction.length).toBe(CURRENCY_DECIMALS[c]);
        },
      ),
    );
  });
});

describe('moneyInputValue', () => {
  it.each([
    [650, 'USD', '6.50'],
    [600, 'USD', '6.00'],
    [-125, 'USD', '-1.25'],
    [580_000, 'LBP', '580000'],
    [0, 'LBP', '0'],
  ] as const)('edits %i %s as %j', (minor, c, text) => {
    expect(moneyInputValue(minor, c)).toBe(text);
  });
});

describe('westernDigits', () => {
  it('turns Arabic-Indic and Persian digits into 0–9 and leaves the rest', () => {
    expect(westernDigits('١٢٣ ۴۵۶ abc 789')).toBe('123 456 abc 789');
  });
});

describe('sumMinor', () => {
  it('adds whole amounts, and an empty list is 0', () => {
    expect(sumMinor([650, 300, 250])).toBe(1200);
    expect(sumMinor([])).toBe(0);
    expect(sumMinor(new Set([100, -40]))).toBe(60);
  });

  it('refuses a fraction, a non-number or a total past the safe range', () => {
    expect(() => sumMinor([650, 0.5])).toThrow(RangeError);
    expect(() => sumMinor([Number.NaN])).toThrow(RangeError);
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrow('Amount out of range');
  });

  it('is the same total in any order, and matches adding with bigint', () => {
    fc.assert(
      fc.property(fc.array(signedIn('USD'), { maxLength: 30 }), (amounts) => {
        const exact = amounts.reduce((sum, amount) => sum + BigInt(amount), 0n);
        expect(BigInt(sumMinor(amounts))).toBe(exact);
        expect(sumMinor([...amounts].reverse())).toBe(sumMinor(amounts));
      }),
    );
  });
});
