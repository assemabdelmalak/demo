import { describe, expect, it } from 'vitest';

import { type Currency } from '../enums.js';
import { printedPriceMinor } from '../money/menu-price.js';
import { type ImportedPrice } from './page.js';
import { dishPriceFlags, optionPriceFlags, pagePriceFlags, unusualPrices } from './price-rules.js';

const price = (
  amount: string | null,
  currency: Currency | null = 'USD',
  label: string | null = null,
): ImportedPrice => ({
  label,
  text: amount ?? '?',
  amount,
  currency,
  minor: amount !== null && currency ? printedPriceMinor(amount, currency) : null,
});

describe('dishPriceFlags (ADR-077)', () => {
  it.each([
    ['an ordinary price', [price('4.50')], []],
    ['no currency yet', [price('450', null)], []],
    ['nothing printed', [], ['price_missing']],
    ['unclear', [price(null)], ['price_unclear']],
    ['cents in pounds', [price('4.50', 'LBP')], ['price_unclear']],
    ['zero', [price('0')], ['price_zero']],
    ['zero, currency unknown', [price('0', null)], ['price_zero']],
    ['just under $1,000', [price('999.99')], []],
    ['$1,000', [price('1000')], ['price_too_high']],
    ['1,000 pounds', [price('1000', 'LBP')], []],
    ['999 pounds', [price('999', 'LBP')], ['price_too_low']],
    ['a price for each size', [price('5', 'USD', 's'), price('8', 'USD', 'l')], []],
    ['two prices', [price('5'), price('8')], ['several_prices']],
    ['one size twice', [price('5', 'USD', 's'), price('8', 'USD', 's')], ['several_prices']],
    ['both currencies', [price('5'), price('450000', 'LBP')], ['several_prices', 'mixed_currency']],
  ])('%s', (_name, prices, flags) => {
    expect(dishPriceFlags(prices)).toEqual(flags);
  });
});

describe('unusualPrices', () => {
  it('finds the one price far from its category, on both sides', () => {
    const dishes = ['4.50', '5', '45', '6', '5.50', '0.55'].map((amount) => [price(amount)]);
    expect(unusualPrices(dishes)).toEqual([false, false, true, false, false, true]);
  });

  it('needs four dishes in the same currency, and leaves unread prices out', () => {
    expect(unusualPrices([[price('5')], [price('6')], [price('90')]])).not.toContain(true);
    const mixed = [price('5'), price('6'), price('450000', 'LBP'), price('7'), price(null)];
    expect(unusualPrices(mixed.map((one) => [one]))).not.toContain(true);
    // Without a currency they are compared among themselves.
    const unknown = ['450', '500', '45', '480'].map((amount) => [price(amount, null)]);
    expect(unusualPrices(unknown)).toEqual([false, false, true, false]);
  });
});

describe('optionPriceFlags and pagePriceFlags', () => {
  it('flags an option dearer than its dish, in the same currency only', () => {
    expect(optionPriceFlags([price('5')], [price('1.50'), null])).toEqual([]);
    expect(optionPriceFlags([price('5')], [price('15')])).toEqual(['option_price_high']);
    expect(optionPriceFlags([price('5')], [price('50000', 'LBP')])).toEqual([]);
    expect(optionPriceFlags([price('5')], [price(null)])).toEqual(['option_price_unclear']);
  });

  it('says what the page must be asked about once', () => {
    expect(pagePriceFlags([price('5'), price('6')])).toEqual([]);
    expect(pagePriceFlags([price('450', null)])).toEqual(['currency_unknown']);
    expect(pagePriceFlags([price('5'), price('450000', 'LBP')])).toEqual(['mixed_currency']);
    const pounds = [price('450', 'LBP'), price('600', 'LBP'), price('450000', 'LBP')];
    expect(pagePriceFlags(pounds)).toEqual(['maybe_thousands']);
    expect(pagePriceFlags([])).toEqual([]);
  });
});
