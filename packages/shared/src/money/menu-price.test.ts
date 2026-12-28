import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type Currency } from '../enums.js';
import {
  comparableAmount,
  parseMenuPrice,
  printedPriceMinor,
  thousandsAmount,
} from './menu-price.js';
import { MAX_PRICE_MINOR } from './money.js';

const one = (amount: string, currency: Currency | null = null, label: string | null = null) => ({
  ok: true,
  prices: [{ label, amount, currency }],
});
const UNCLEAR = { ok: false, reason: 'unclear' };

describe('parseMenuPrice: one price', () => {
  it.each([
    // The plan's own examples.
    ['٤٥٠٬٠٠٠ ل.ل', one('450000', 'LBP')],
    ['450.000 LL', one('450000', 'LBP')],
    ['$4.50', one('4.50', 'USD')],
    // Thousands as they are printed here.
    ['450,000 L.L.', one('450000', 'LBP')],
    ['450 000 LL', one('450000', 'LBP')],
    ["450'000 LBP", one('450000', 'LBP')],
    ['٤٥٠،٠٠٠ ليرة لبنانية', one('450000', 'LBP')],
    ['۴۵۰۰۰۰', one('450000')],
    ['1.250.000 ل.ل.', one('1250000', 'LBP')],
    ['450K LL', one('450000', 'LBP')],
    ['450 ألف ليرة', one('450000', 'LBP')],
    ['1.5k', one('1500')],
    ['1,250.00 $', one('1250.00', 'USD')],
    ['1.250,00 USD', one('1250.00', 'USD')],
    // Decimals.
    ['4,5', one('4.50')],
    ['٤٫٥٠ دولار', one('4.50', 'USD')],
    ['US$ 12', one('12', 'USD')],
    ['0.75$', one('0.75', 'USD')],
    // A currency nobody printed stays unknown, and zeros are never added.
    ['450', one('450')],
    ['12.5', one('12.50')],
    // An option's extra price, and nothing to pay.
    ['+ $1.50', one('1.50', 'USD')],
    ['مجاناً', one('0')],
    ['Free', one('0')],
    // Marks that show the direction of the text.
    ['\u200f٤٥٠٬٠٠٠\u200e ل.ل', one('450000', 'LBP')],
  ])('%s', (text, expected) => {
    expect(parseMenuPrice(text)).toEqual(expected);
  });

  it.each([
    ['Small $5', one('5', 'USD', 'Small')],
    ['(S): 5', one('5', null, 'S')],
    ['كبير ٨$', one('8', 'USD', 'كبير')],
    ['8$ كبير', one('8', 'USD', 'كبير')],
    ['6 pcs 4.50', one('4.50', null, '6 pcs')],
    ['1/2 kg 10', one('10', null, '½ kg')],
    ['½ فروج 9$', one('9', 'USD', '½ فروج')],
    ['20$/kg', one('20', 'USD', 'kg')],
    ['1,800,000 L.L. / كيلو', one('1800000', 'LBP', 'كيلو')],
  ])('with its size: %s', (text, expected) => {
    expect(parseMenuPrice(text)).toEqual(expected);
  });
});

describe('parseMenuPrice: several prices', () => {
  const prices = (text: string) => {
    const result = parseMenuPrice(text);
    return result.ok ? result.prices.map((p) => [p.label, p.amount, p.currency]) : result.reason;
  };

  it('reads a price for each size', () => {
    expect(prices('S 5 / L 8')).toEqual([
      ['S', '5', null],
      ['L', '8', null],
    ]);
    expect(prices('صغير ٥ | وسط ٧ | كبير ٩')).toEqual([
      ['صغير', '5', null],
      ['وسط', '7', null],
      ['كبير', '9', null],
    ]);
    expect(prices('1/2 kg 10 / 1 kg 18')).toEqual([
      ['½ kg', '10', null],
      ['1 kg', '18', null],
    ]);
    expect(prices('8 / 12')).toEqual([
      [null, '8', null],
      [null, '12', null],
    ]);
  });

  it('lets one mark speak for every size only when each number is an ordinary price in it', () => {
    expect(prices('S 5 / L 8 $')).toEqual([
      ['S', '5', 'USD'],
      ['L', '8', 'USD'],
    ]);
    expect(prices('S 200,000 - L 350,000 LL')).toEqual([
      ['S', '200000', 'LBP'],
      ['L', '350000', 'LBP'],
    ]);
    expect(prices('$5 / 450,000 LL')).toEqual([
      [null, '5', 'USD'],
      [null, '450000', 'LBP'],
    ]);
    expect(prices('5 / 450,000 LL')).toBe('unclear');
    expect(prices('$5 / 450,000')).toBe('unclear');
    expect(prices('$5 / 450,000 LL / 6')).toBe('unclear');
  });
});

describe('parseMenuPrice: never a guess', () => {
  it.each([
    'market price',
    'سعر السوق',
    'S.P.',
    '4.5O',
    '45O,OOO',
    '4..5',
    '4.',
    '.50',
    '0.500',
    '05',
    '4.5555',
    '45,00,000',
    '3.000,000',
    '12 345',
    '4$50',
    '450$000',
    '4 50 $',
    '-5',
    '$ -5',
    '5-8',
    '~5',
    '5?',
    '€5',
    '5 euro',
    'AED 20',
    '٢٠ درهم',
    '$5 LL',
    // Pounds have no cents, and a thousandth is not one either.
    '4.50 LL',
    '450.00 LL',
    '5 kg',
    '450 L',
    '٤٥٠ ل',
    'S 5 L 8',
    'S / 5',
    'S 5 / kg',
    '5 / ?',
    '1.500k',
    '0k',
    '99999999999',
    '200,000 $',
    '2,000,000,000 LL',
    Array(12).fill('5').join('/'),
    '5'.padStart(300),
  ])('%s', (text) => {
    expect(parseMenuPrice(text)).toEqual(UNCLEAR);
  });

  it('says when there is nothing', () => {
    expect(parseMenuPrice(' \u200f ')).toEqual({ ok: false, reason: 'empty' });
  });
});

describe('parseMenuPrice: properties', () => {
  const runs = { numRuns: 2_000 };
  const arabic = (text: string) =>
    text.replace(/\d/g, (digit) => String.fromCharCode(0x0660 + Number(digit)));
  const group = (whole: string, mark: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, mark);

  it('gives back exactly the pounds that were printed, in every style', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_PRICE_MINOR.LBP }),
        fc.constantFrom('', ',', '.', '٬', '،', "'", '’'),
        fc.constantFrom('LL', 'L.L.', 'LBP', 'ل.ل', 'ل.ل.', 'ليرة'),
        fc.constantFrom('', ' ', '\u00a0'),
        fc.boolean(),
        fc.boolean(),
        (pounds, mark, symbol, space, before, inArabic) => {
          const digits = group(String(pounds), mark);
          const number = inArabic ? arabic(digits) : digits;
          const text = before ? `${symbol}${space}${number}` : `${number}${space}${symbol}`;
          const result = parseMenuPrice(text);
          if (!result.ok) throw new Error(`unclear: ${text}`);
          expect(result.prices).toHaveLength(1);
          expect(result.prices[0]?.currency).toBe('LBP');
          expect(printedPriceMinor(result.prices[0]?.amount ?? '', 'LBP')).toBe(pounds);
        },
      ),
      runs,
    );
  });

  it('gives back exactly the cents that were printed, in every style', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_PRICE_MINOR.USD }),
        fc.constantFrom(['', '.'], ['', ','], [',', '.'], ['.', ','], ['٬', '٫']),
        fc.boolean(),
        (cents, [thousands = '', point = ''], inArabic) => {
          const text = String(cents).padStart(3, '0');
          const whole = group(text.slice(0, -2), thousands);
          const number = `${whole}${point}${text.slice(-2)}`;
          const result = parseMenuPrice(`$${inArabic ? arabic(number) : number}`);
          if (!result.ok) throw new Error(`unclear: ${number}`);
          expect(printedPriceMinor(result.prices[0]?.amount ?? '', 'USD')).toBe(cents);
          expect(comparableAmount(result.prices[0]?.amount ?? '')).toBe(cents);
        },
      ),
      runs,
    );
  });

  const pieces = fc.constantFrom(
    ...'0123456789٠٤٥.,،٬٫ /|-+$'.split(''),
    ...['LL', 'ل.ل', 'S', 'L', 'كبير', 'k', 'kg', '€', '000', '\n', '½', 'O'],
  );
  const anyText = fc.oneof(
    fc.string({ maxLength: 30 }),
    fc.array(pieces, { maxLength: 14 }).map((parts) => parts.join('')),
  );

  it('uses every printed digit and adds none but a zero after the point', () => {
    const digits = (text: string) => text.replace(/\D/g, '');
    let read = 0;
    fc.assert(
      fc.property(anyText, (text) => {
        const result = parseMenuPrice(text);
        // "k" adds zeros and "½" takes digits away: both have their own cases above.
        if (!result.ok || /k/i.test(text) || /[½⅓¼¾]/u.test(JSON.stringify(result))) return;
        read += 1;
        const amounts = result.prices.map(({ label, amount }) => `${label ?? ''} ${amount}`);
        const left = Array.from(digits(amounts.join(' ')));
        const printed = text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
        for (const digit of digits(printed)) {
          const at = left.indexOf(digit);
          expect(at, `${digit} of ${JSON.stringify(text)}`).toBeGreaterThanOrEqual(0);
          left.splice(at, 1);
        }
        expect(left.every((digit) => digit === '0') && left.length <= result.prices.length).toBe(
          true,
        );
      }),
      { numRuns: 10_000 },
    );
    expect(read).toBeGreaterThan(300);
  });

  it('never gives a fraction of a cent or of a pound, whatever the text', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const result = parseMenuPrice(text);
        if (!result.ok) return;
        expect(result.prices.length).toBeGreaterThan(0);
        for (const { amount, currency } of result.prices) {
          expect(amount).toMatch(/^(0|[1-9]\d*)(\.\d\d)?$/);
          const minors = (currency ? [currency] : (['USD', 'LBP'] as const)).map((one) =>
            printedPriceMinor(amount, one),
          );
          expect(minors.some((minor) => minor !== null)).toBe(true);
          for (const minor of minors) {
            if (minor !== null) expect(Number.isSafeInteger(minor) && minor >= 0).toBe(true);
          }
        }
      }),
      runs,
    );
  });
});

describe('thousandsAmount: three zeros the menu leaves out (ADR-078)', () => {
  it.each([
    ['450', '450000'],
    ['12.50', '12500'],
    ['0.50', '500'],
    ['1', '1000'],
    ['0', '0'],
  ])('%s is %s', (printed, meant) => {
    expect(thousandsAmount(printed)).toBe(meant);
  });

  it('is a thousand times the amount, exactly', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 99_999 }), (hundredths) => {
        const whole = String(Math.trunc(hundredths / 100));
        const amount = `${whole}.${String(hundredths % 100).padStart(2, '0')}`;
        expect(printedPriceMinor(thousandsAmount(amount), 'LBP')).toBe(hundredths * 10);
      }),
      { numRuns: 1_000 },
    );
  });
});
