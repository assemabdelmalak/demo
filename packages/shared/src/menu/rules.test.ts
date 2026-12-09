import { describe, expect, it } from 'vitest';

import { type ItemTag } from '../enums.js';
import { MAX_PRICE_MINOR } from '../money/money.js';
import {
  defaultLanguageNameIssues,
  dishPriceIssues,
  dishVariantIssues,
  type DishVariantInput,
} from './rules.js';

const size = (
  en: string,
  priceMinor: number,
  isDefault = false,
  ar?: string,
): DishVariantInput => ({
  name: ar ? { en, ar } : { en },
  priceMinor,
  isDefault,
});

const codes = (issues: { code?: string; path: string[] }[]) =>
  issues.map((issue) => [issue.code, issue.path.join('.')]);

describe('defaultLanguageNameIssues', () => {
  it('needs a name in the default language, under the field it names', () => {
    expect(defaultLanguageNameIssues({ en: 'Hummus' }, 'en')).toEqual([]);
    expect(codes(defaultLanguageNameIssues({ en: 'Hummus' }, 'ar', 'title'))).toEqual([
      [undefined, 'title.ar'],
    ]);
    expect(defaultLanguageNameIssues({ ar: '  ' }, 'ar')).toHaveLength(1);
  });
});

describe('dishPriceIssues', () => {
  const dish = (
    basePriceMinor: number,
    itemTags: ItemTag[] = [],
    variants: DishVariantInput[] = [],
  ) => ({
    basePriceMinor,
    itemTags,
    variants,
  });

  it('accepts a price above 0', () => {
    expect(dishPriceIssues(dish(650), 'USD')).toEqual([]);
    expect(dishPriceIssues(dish(1), 'LBP')).toEqual([]);
  });

  it('refuses a price of 0 unless the dish is tagged free', () => {
    expect(codes(dishPriceIssues(dish(0), 'USD'))).toEqual([['price_required', 'basePriceMinor']]);
    expect(dishPriceIssues(dish(0, ['free']), 'USD')).toEqual([]);
  });

  it('refuses a price on a dish tagged free, so a "Free" badge never sits on a charge', () => {
    expect(codes(dishPriceIssues(dish(100, ['free', 'new']), 'USD'))).toEqual([
      ['free_priced', 'basePriceMinor'],
    ]);
  });

  it('refuses a price above the currency limit', () => {
    expect(dishPriceIssues(dish(MAX_PRICE_MINOR.USD), 'USD')).toEqual([]);
    expect(codes(dishPriceIssues(dish(MAX_PRICE_MINOR.USD + 1), 'USD'))).toEqual([
      ['too_large', 'basePriceMinor'],
    ]);
    expect(dishPriceIssues(dish(MAX_PRICE_MINOR.USD + 1), 'LBP')).toEqual([]);
  });

  it('checks each size and ignores the base price when the dish has sizes', () => {
    expect(
      dishPriceIssues(dish(0, [], [size('Small', 500, true), size('Large', 800)]), 'USD'),
    ).toEqual([]);
    expect(
      codes(dishPriceIssues(dish(900, [], [size('Small', 500, true), size('Large', 0)]), 'USD')),
    ).toEqual([['price_required', 'variants.1.priceMinor']]);
    expect(
      codes(
        dishPriceIssues(dish(0, ['free'], [size('Small', 0, true), size('Large', 100)]), 'USD'),
      ),
    ).toEqual([['free_priced', 'variants.1.priceMinor']]);
  });
});

describe('dishVariantIssues', () => {
  it('accepts no sizes, or sizes with one default and different names', () => {
    expect(dishVariantIssues([], 'en')).toEqual([]);
    expect(
      dishVariantIssues(
        [size('Small', 500, true, 'صغير'), size('Large', 800, false, 'كبير')],
        'en',
      ),
    ).toEqual([]);
  });

  it('needs exactly one default size', () => {
    expect(codes(dishVariantIssues([size('Small', 500), size('Large', 800)], 'en'))).toEqual([
      ['default_count', 'variants'],
    ]);
    expect(
      codes(dishVariantIssues([size('Small', 500, true), size('Large', 800, true)], 'en')),
    ).toEqual([['default_count', 'variants']]);
  });

  it('refuses two sizes with the same name in any language, ignoring case and spaces', () => {
    expect(
      codes(dishVariantIssues([size('Small', 500, true), size(' small ', 800)], 'en')),
    ).toEqual([['duplicate_name', 'variants.1.name.en']]);
    expect(
      codes(
        dishVariantIssues(
          [size('Small', 500, true, 'عادي'), size('Big', 800, false, 'عادي')],
          'en',
        ),
      ),
    ).toEqual([['duplicate_name', 'variants.1.name.ar']]);
  });

  it("needs each size's name in the restaurant's default language", () => {
    expect(
      codes(dishVariantIssues([size('Small', 500, true, 'صغير'), size('Large', 800)], 'ar')),
    ).toEqual([[undefined, 'variants.1.name.ar']]);
  });
});
