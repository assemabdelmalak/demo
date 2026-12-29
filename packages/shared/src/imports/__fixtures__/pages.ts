import { type Currency } from '../../enums.js';
import { type LocalizedText } from '../../localized-text.js';
import { parseMenuPrice, printedPriceMinor } from '../../money/menu-price.js';
import { type ImportedDish, type ImportedPage, type ImportedPrice } from '../page.js';

/** Pages as the reading leaves them (ADR-077), for the tests of the draft. */

/** "$4.50", "S 5 / L 8": as `toImportedPage` turns them into prices. */
export function printed(text: string, page: Currency | null = null): ImportedPrice[] {
  const read = parseMenuPrice(text);
  if (!read.ok) {
    return read.reason === 'empty'
      ? []
      : [{ label: null, text, amount: null, currency: page, minor: null }];
  }
  return read.prices.map(({ label, amount, currency }) => {
    const known = currency ?? page;
    return {
      label,
      text,
      amount,
      currency: known,
      minor: known ? printedPriceMinor(amount, known) : null,
    };
  });
}

export const dish = (
  names: LocalizedText | string,
  price: string | ImportedPrice[],
  more: Partial<ImportedDish> = {},
): ImportedDish => ({
  names: typeof names === 'string' ? { en: names } : names,
  descriptions: {},
  prices: typeof price === 'string' ? printed(price) : price,
  options: [],
  ingredients: [],
  diets: [],
  tags: [],
  spicy: false,
  allergens: [],
  claims: [],
  flags: [],
  unsure: [],
  secondReading: null,
  ...more,
});

export const page = (
  categories: [LocalizedText | string, ImportedDish[]][],
  more: Partial<ImportedPage> = {},
): ImportedPage => ({
  format: 1,
  handwritten: false,
  legibility: 'clear',
  currency: null,
  priceNotes: [],
  categories: categories.map(([names, dishes]) => ({
    names: typeof names === 'string' ? (names === '' ? {} : { en: names }) : names,
    dishes,
  })),
  missed: [],
  unreadLines: [],
  flags: [],
  ...more,
});
