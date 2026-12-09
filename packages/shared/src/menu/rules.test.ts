import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type ItemTag } from '../enums.js';
import { MAX_PRICE_MINOR } from '../money/money.js';
import {
  defaultLanguageNameIssues,
  dishPriceIssues,
  dishVariantIssues,
  type DishVariantInput,
  ingredientIssues,
  MAX_MODIFIER_OPTIONS,
  type ModifierGroupInput,
  modifierGroupIssues,
  type ModifierOptionInput,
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

describe('modifierGroupIssues', () => {
  const option = (en: string, priceDeltaMinor = 0, isDefault = false): ModifierOptionInput => ({
    name: { en },
    priceDeltaMinor,
    isDefault,
  });
  const group = (
    minSelect: number,
    maxSelect: number,
    options: ModifierOptionInput[],
  ): ModifierGroupInput => ({ name: { en: 'Side' }, minSelect, maxSelect, options });
  const check = (input: ModifierGroupInput, currency: 'USD' | 'LBP' = 'USD') =>
    codes(modifierGroupIssues(input, 'en', currency));

  it('accepts the seeded shapes: optional, exactly one, and pick several', () => {
    expect(check(group(0, 1, [option('Chicken', 300), option('Halloumi', 250)]))).toEqual([]);
    expect(check(group(1, 1, [option('Fries', 0, true), option('Salad')]))).toEqual([]);
    expect(
      check(group(0, 3, [option('Pickles', 0, true), option('Mint', 0, true), option('Onion')])),
    ).toEqual([]);
  });

  it('needs a name in the default language', () => {
    expect(
      codes(modifierGroupIssues({ ...group(0, 1, [option('A')]), name: {} }, 'en', 'USD')),
    ).toEqual([[undefined, 'name.en']]);
  });

  it('refuses a minimum above the maximum', () => {
    expect(check(group(2, 1, [option('A'), option('B')]))).toEqual([
      ['min_above_max', 'minSelect'],
    ]);
  });

  it('needs at least one option, and as many as a diner must choose', () => {
    expect(check(group(0, 1, []))).toEqual([['too_few_options', 'options']]);
    expect(check(group(2, 2, [option('A')]))).toEqual([['too_few_options', 'options']]);
    expect(modifierGroupIssues(group(3, 3, [option('A')]), 'en', 'USD')[0]?.message).toBe(
      'Add at least 3 options',
    );
  });

  it('allows at most one default when a diner picks one, and no more than the maximum', () => {
    expect(check(group(1, 1, [option('Fries', 0, true), option('Salad', 0, true)]))).toEqual([
      ['too_many_defaults', 'options'],
    ]);
    expect(
      check(group(0, 2, [option('A', 0, true), option('B', 0, true), option('C', 0, true)])),
    ).toEqual([['too_many_defaults', 'options']]);
  });

  it('refuses two options with one name and unnamed options', () => {
    expect(check(group(0, 1, [option('Chicken'), option(' chicken ')]))).toEqual([
      ['duplicate_name', 'options.1.name.en'],
    ]);
    expect(
      check(group(0, 1, [option('Chicken'), { ...option(''), name: { ar: 'دجاج' } }])),
    ).toEqual([[undefined, 'options.1.name.en']]);
  });

  it("holds extra prices to the currency's limit", () => {
    expect(check(group(0, 1, [option('Gold leaf', 10_000_001)]))).toEqual([
      ['too_large', 'options.0.priceDeltaMinor'],
    ]);
    expect(check(group(0, 1, [option('Gold leaf', 10_000_001)]), 'LBP')).toEqual([]);
  });

  it('accepts every group a diner can complete, and refuses the rest', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_MODIFIER_OPTIONS }),
        fc.integer({ min: 1, max: MAX_MODIFIER_OPTIONS }),
        fc.array(fc.boolean(), { maxLength: MAX_MODIFIER_OPTIONS }),
        (minSelect, maxSelect, defaults) => {
          const options = defaults.map((isDefault, index) =>
            option(`Option ${String(index)}`, index * 50, isDefault),
          );
          const completable =
            minSelect <= maxSelect &&
            options.length >= Math.max(1, minSelect) &&
            defaults.filter(Boolean).length <= maxSelect;
          expect(check(group(minSelect, maxSelect, options)).length === 0).toBe(completable);
        },
      ),
    );
  });
});

describe('ingredientIssues', () => {
  it('needs default-language names that differ', () => {
    expect(
      ingredientIssues([{ name: { en: 'Chickpeas' } }, { name: { en: 'Tahini' } }], 'en'),
    ).toEqual([]);
    expect(
      codes(
        ingredientIssues(
          [{ name: { en: 'Tahini', ar: 'طحينة' } }, { name: { ar: 'طحينة' } }],
          'en',
        ),
      ),
    ).toEqual([
      [undefined, 'ingredients.1.name.en'],
      ['duplicate_name', 'ingredients.1.name.ar'],
    ]);
  });
});
