import { type RightDish, type RightPage, type RightPrice } from '../sample-menu.js';

/** Builders for tests: the right answers for a small page, and what the test changes. */

export const rightPrice = (amount: string, change: Partial<RightPrice> = {}): RightPrice => ({
  text: `$${amount}`,
  amount,
  currency: 'USD',
  ...change,
});

export const rightDish = (
  name: string,
  price: string | RightPrice[],
  change: Partial<RightDish> = {},
): RightDish => ({
  names: { en: name },
  prices: typeof price === 'string' ? [rightPrice(price)] : price,
  options: [],
  allergens: [],
  ...change,
});

export const rightPage = (dishes: RightDish[], change: Partial<RightPage> = {}): RightPage => ({
  file: 'page-1.webp',
  part: 0,
  handwritten: false,
  currency: null,
  priceNotes: [],
  otherLines: [],
  categories: [{ names: { en: 'Mezza' }, dishes }],
  ...change,
});
