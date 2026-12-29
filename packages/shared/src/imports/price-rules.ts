import { type Currency } from '../enums.js';
import { comparableAmount } from '../money/menu-price.js';
import { type ImportDishFlag, type ImportedPrice, type ImportPageFlag } from './page.js';

/**
 * Prices that look wrong (ADR-077), decided by code from the exact amounts. Used when a page is
 * read, and again when pages are merged or a price is corrected.
 */

/** From this price on a dish in dollars is flagged. */
export const HIGH_PRICE_USD_MINOR = 100_000;
/** Under this price a dish in pounds is flagged. */
export const LOW_PRICE_LBP_MINOR = 1_000;
/** So many times over or under the middle price of its category is unusual. */
const UNUSUAL_FACTOR = 5;
/** With fewer dishes than this a category has no usual price. */
const UNUSUAL_MIN_DISHES = 4;

const PLAUSIBLE: Record<Currency, (minor: number) => ImportDishFlag | null> = {
  USD: (minor) => (minor >= HIGH_PRICE_USD_MINOR ? 'price_too_high' : null),
  LBP: (minor) => (minor < LOW_PRICE_LBP_MINOR ? 'price_too_low' : null),
};

/** What is wrong with a dish's own prices, each flag once. */
export function dishPriceFlags(prices: readonly ImportedPrice[]): ImportDishFlag[] {
  if (prices.length === 0) return ['price_missing'];
  const flags = new Set<ImportDishFlag>();
  for (const { amount, currency, minor } of prices) {
    if (amount === null || (currency !== null && minor === null)) flags.add('price_unclear');
    else if (comparableAmount(amount) === 0) flags.add('price_zero');
    else if (currency !== null && minor !== null) {
      const wrong = PLAUSIBLE[currency](minor);
      if (wrong) flags.add(wrong);
    }
  }
  const labels = prices.map(({ label }) => label ?? '');
  if (prices.length > 1 && (labels.includes('') || new Set(labels).size < labels.length)) {
    flags.add('several_prices');
  }
  if (new Set(prices.flatMap(({ currency }) => currency ?? [])).size > 1) {
    flags.add('mixed_currency');
  }
  return [...flags];
}

/** The lowest price of each currency; a price with no currency is compared among its own kind. */
function lowest(prices: readonly ImportedPrice[]): Map<Currency | null, number> {
  const found = new Map<Currency | null, number>();
  for (const { amount, currency } of prices) {
    if (amount === null) continue;
    const value = comparableAmount(amount);
    if (value > 0) found.set(currency, Math.min(value, found.get(currency) ?? value));
  }
  return found;
}

/** For each dish of a category, whether its price is far from the others'. */
export function unusualPrices(dishes: readonly (readonly ImportedPrice[])[]): boolean[] {
  const values = dishes.map(lowest);
  const byCurrency = new Map<Currency | null, number[]>();
  for (const own of values) {
    for (const [currency, value] of own) {
      const all = byCurrency.get(currency);
      if (all) all.push(value);
      else byCurrency.set(currency, [value]);
    }
  }
  const middles = new Map(
    [...byCurrency].flatMap(([currency, all]) => {
      const middle = all.sort((a, b) => a - b)[Math.floor((all.length - 1) / 2)];
      return all.length < UNUSUAL_MIN_DISHES || middle === undefined
        ? []
        : [[currency, middle] as const];
    }),
  );
  return values.map((own) =>
    [...own].some(([currency, value]) => {
      const middle = middles.get(currency);
      if (middle === undefined) return false;
      return value > middle * UNUSUAL_FACTOR || value * UNUSUAL_FACTOR < middle;
    }),
  );
}

/** What is wrong with the extra prices of a dish's options. */
export function optionPriceFlags(
  dish: readonly ImportedPrice[],
  options: readonly (ImportedPrice | null)[],
): ImportDishFlag[] {
  const flags = new Set<ImportDishFlag>();
  const prices = lowest(dish);
  for (const option of options) {
    if (!option) continue;
    const { amount, currency, minor } = option;
    if (amount === null || (currency !== null && minor === null)) {
      flags.add('option_price_unclear');
      continue;
    }
    const price = prices.get(currency);
    if (price !== undefined && comparableAmount(amount) > price) flags.add('option_price_high');
  }
  return [...flags];
}

/** What a page's prices say together. Call with the prices of every dish on it. */
export function pagePriceFlags(prices: readonly ImportedPrice[]): ImportPageFlag[] {
  const read = prices.filter(({ amount }) => amount !== null && comparableAmount(amount) > 0);
  const flags: ImportPageFlag[] = [];
  if (read.some(({ currency }) => currency === null)) flags.push('currency_unknown');
  if (new Set(read.flatMap(({ currency }) => currency ?? [])).size > 1) {
    flags.push('mixed_currency');
  }
  const pounds = read.filter(({ currency }) => currency === 'LBP');
  const low = pounds.filter(({ minor }) => minor !== null && minor < LOW_PRICE_LBP_MINOR);
  if (low.length * 2 > pounds.length) flags.push('maybe_thousands');
  return flags;
}
