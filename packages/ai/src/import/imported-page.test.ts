import { describe, expect, it } from 'vitest';

import { importedPageSchema } from '@radd/shared';

import { checkOf, dishAnswerOf, pageAnswerOf, printedPrice } from './__fixtures__/pages.js';
import { isDifficult, toImportedPage } from './imported-page.js';
import { type DishAnswer, type MenuPageAnswer } from './page-answer.js';

const built = (answer: MenuPageAnswer, check = checkOf(answer)) => {
  const page = toImportedPage(answer, check);
  // What is stored must be what the next step can read.
  expect(importedPageSchema.parse(page)).toEqual(page);
  return page;
};
const only = (dish: DishAnswer, change: Partial<MenuPageAnswer> = {}) => {
  const page = built(pageAnswerOf([dish], change));
  const found = page.categories[0]?.dishes[0];
  if (!found) throw new Error('no dish');
  return found;
};

describe('toImportedPage: prices (ADR-077)', () => {
  it.each([
    ['٤٥٠٬٠٠٠ ل.ل', [['450000', 'LBP', 450_000]]],
    ['450.000 LL', [['450000', 'LBP', 450_000]]],
    ['$4.50', [['4.50', 'USD', 450]]],
    // The page says dollars, the text does not.
    [
      'S 5 / L 8',
      [
        ['5', 'USD', 500],
        ['8', 'USD', 800],
      ],
    ],
  ])('%s becomes exact money', (text, expected) => {
    const dish = only(dishAnswerOf('Hummus', text));
    expect(dish.prices.map(({ amount, currency, minor }) => [amount, currency, minor])).toEqual(
      expected,
    );
    expect(dish.flags).toEqual([]);
    expect(dish.prices.every((price) => price.text === text)).toBe(true);
  });

  it('takes the currency from the text, then its column, then the page, then the owner', () => {
    const currencyOf = (text: string, column: 'LBP' | 'none', page: 'USD' | 'none') => {
      const answer = pageAnswerOf(
        [dishAnswerOf('Hummus', [printedPrice(text, { currency: column })])],
        { currency: page },
      );
      const result = toImportedPage(answer, checkOf(answer), { currencyHint: 'LBP' });
      return result.categories[0]?.dishes[0]?.prices[0]?.currency;
    };
    expect(currencyOf('$450', 'LBP', 'USD')).toBe('USD');
    expect(currencyOf('450000', 'LBP', 'USD')).toBe('LBP');
    expect(currencyOf('450', 'none', 'USD')).toBe('USD');
    expect(currencyOf('450000', 'none', 'none')).toBe('LBP');
  });

  it('leaves the currency open when nobody said it, and never adds zeros', () => {
    const page = built(pageAnswerOf([dishAnswerOf('Hummus', '450')], { currency: 'none' }));
    expect(page.categories[0]?.dishes[0]?.prices).toEqual([
      { label: null, text: '450', amount: '450', currency: null, minor: null },
    ]);
    expect(page.flags).toEqual(['currency_unknown']);
    const pounds = built(pageAnswerOf([dishAnswerOf('Hummus', '450 LL')]));
    expect(pounds.categories[0]?.dishes[0]?.prices[0]?.minor).toBe(450);
    expect(pounds.categories[0]?.dishes[0]?.flags).toEqual(['price_too_low']);
    expect(pounds.flags).toEqual(['maybe_thousands']);
  });

  it('keeps the size from beside the price or from its text, once', () => {
    const labels = (label: string, text: string) =>
      only(dishAnswerOf('Juice', [printedPrice(text, { label })])).prices.map((p) => p.label);
    expect(labels('Small', '5')).toEqual(['Small']);
    expect(labels('S', 'S 5')).toEqual(['S']);
    expect(labels('', 'S 5 / L 8')).toEqual(['S', 'L']);
    expect(labels('Fresh', 'L 8')).toEqual(['Fresh L']);
  });

  it('flags what looks wrong, and says why', () => {
    const flagsOf = (text: string, change: Partial<DishAnswer> = {}) =>
      only(dishAnswerOf('Hummus', text, change)).flags;
    expect(flagsOf('market price')).toEqual(['price_unclear']);
    expect(flagsOf('')).toEqual(['price_missing']);
    expect(flagsOf('0')).toEqual(['price_zero']);
    expect(flagsOf('1500')).toEqual(['price_too_high']);
    expect(flagsOf('5 / 8')).toEqual(['several_prices']);
    expect(flagsOf('$5 / 450,000 LL')).toEqual(['several_prices', 'mixed_currency']);
    expect(flagsOf('5', { unsure: ['name'] })).toEqual(['unsure']);
    expect(flagsOf('5', { handwritten: true })).toEqual(['handwritten']);
    const cheese = (text: string) => ({ options: [printedPrice(text, { label: 'Extra dip' })] });
    expect(flagsOf('5', cheese('+1.50'))).toEqual([]);
    expect(flagsOf('5', cheese(''))).toEqual([]);
    expect(flagsOf('5', cheese('15'))).toEqual(['option_price_high']);
    expect(flagsOf('5', cheese('1..5'))).toEqual(['option_price_unclear']);
  });

  it('finds the price far from the others of its category', () => {
    const prices = ['4', '5', '55', '6', '5.50'];
    const page = built(
      pageAnswerOf(prices.map((price, i) => dishAnswerOf(`Dish ${'abcde'[i]}`, price))),
    );
    expect(page.categories[0]?.dishes.map(({ flags }) => flags)).toEqual([
      [],
      [],
      ['price_unusual'],
      [],
      [],
    ]);
  });
});

describe('toImportedPage: the second reader', () => {
  const answer = pageAnswerOf([dishAnswerOf('Hummus', '4.50'), dishAnswerOf('Fattoush', '6')]);

  it('keeps both readings when they differ', () => {
    const page = built(answer, {
      dishes: [
        { name: 'Hummus', prices: ['4.80'] },
        { name: 'Fattoush', prices: ['6'] },
      ],
    });
    const [hummus, fattoush] = page.categories[0]?.dishes ?? [];
    expect(hummus).toMatchObject({ flags: ['readers_disagree'], secondReading: ['4.80'] });
    expect(fattoush).toMatchObject({ flags: [], secondReading: null });
  });

  it('flags a dish it did not see, and names one only it saw', () => {
    const page = built(answer, {
      dishes: [
        { name: 'Hummus', prices: ['4.50'] },
        { name: 'Grilled halloumi', prices: ['7'] },
        { name: 'Call 03/123456', prices: ['5'] },
        { name: 'Heading', prices: [] },
      ],
    });
    expect(page.categories[0]?.dishes[1]?.flags).toEqual(['seen_once']);
    expect(page.missed).toEqual([{ name: 'Grilled halloumi', price: '7' }]);
    expect(page.flags).toEqual(['dish_missed']);
  });

  it('does not take an option for a missed dish', () => {
    const withOption = pageAnswerOf([
      dishAnswerOf('Burger', '9', { options: [printedPrice('1', { label: 'Extra cheese' })] }),
    ]);
    const { dishes } = checkOf(withOption);
    const page = built(withOption, {
      dishes: [...dishes, { name: 'Extra cheese', prices: ['1'] }],
    });
    expect(page.missed).toEqual([]);
  });

  it.each([null, { dishes: [] }])('says that nothing was double-checked without it', (check) => {
    const page = toImportedPage(answer, check);
    expect(page.flags).toEqual(['not_double_checked']);
    for (const dish of page.categories[0]?.dishes ?? []) {
      expect(dish.flags).toEqual(['not_double_checked']);
    }
    // Asking a stronger model would not change that.
    expect(isDifficult(page, answer)).toBe(false);
  });
});

describe('toImportedPage: text', () => {
  it('keeps each language as printed, by the script it is in', () => {
    const dish = only(
      dishAnswerOf('Hummus', '5', {
        names: [
          { lang: 'en', text: 'حمّص بطحينة' },
          { lang: 'en', text: 'Hummus' },
          { lang: 'en', text: 'Hommos' },
        ],
        descriptions: [{ lang: 'fr', text: ' Pois  chiches\n et citron ' }],
      }),
    );
    expect(dish.names).toEqual({ ar: 'حمّص بطحينة', en: 'Hummus / Hommos' });
    expect(dish.descriptions).toEqual({ fr: 'Pois chiches et citron' });
  });

  it('takes allergen claims out of the description and out of the mentions', () => {
    const dish = only(
      dishAnswerOf('Cookies', '3', {
        descriptions: [
          { lang: 'en', text: 'Crunchy oat cookies, nut-free' },
          { lang: 'ar', text: 'كوكيز شوفان، خالٍ من المكسّرات' },
        ],
        allergens: [
          { allergen: 'milk', says: 'contains', words: 'Contains milk' },
          { allergen: 'eggs', says: 'may_contain', words: 'May contain egg' },
          { allergen: 'gluten', says: 'without', words: 'GF' },
          // The model calls it a warning; the words are a promise.
          { allergen: 'sesame', says: 'contains', words: 'without sesame' },
          { allergen: 'fish', says: 'contains', words: ' ' },
        ],
      }),
    );
    expect(dish.descriptions).toEqual({ en: 'Crunchy oat cookies', ar: 'كوكيز شوفان' });
    expect(dish.claims).toEqual(['nut-free', 'خالٍ من المكسّرات', 'GF', 'without sesame']);
    expect(dish.allergens).toEqual([
      { allergen: 'milk', status: 'contains', words: 'Contains milk' },
      { allergen: 'eggs', status: 'may_contain', words: 'May contain egg' },
    ]);
    expect(dish.flags).toEqual(['allergen_claim']);
    expect(only(dishAnswerOf('Gluten-free pizza', '9')).flags).toEqual(['allergen_claim']);
  });

  it('takes a diet only with the words that say so, for a look', () => {
    const dish = only(
      dishAnswerOf('Falafel', '3', {
        diets: [
          { tag: 'vegan', words: '(V)' },
          { tag: 'halal', words: '' },
        ],
        marks: ['spicy', 'new', 'new'],
      }),
    );
    expect(dish).toMatchObject({
      diets: [{ tag: 'vegan', words: '(V)' }],
      tags: ['new'],
      spicy: true,
      flags: ['diet_label'],
    });
  });

  it('flags every dish that a heading or a size makes an allergen claim about', () => {
    const under = (heading: string) =>
      built(
        pageAnswerOf([], {
          categories: [
            {
              names: [{ lang: 'en', text: heading }],
              dishes: [dishAnswerOf('Brownie', '5'), dishAnswerOf('Cookie', '3')],
            },
          ],
        }),
      ).categories.flatMap(({ dishes }) => dishes.map(({ flags }) => flags));
    expect(under('Gluten-free desserts')).toEqual([['allergen_claim'], ['allergen_claim']]);
    expect(under('حلويات خالية من المكسرات')).toEqual([['allergen_claim'], ['allergen_claim']]);
    expect(under('Desserts')).toEqual([[], []]);

    const sizes = [
      printedPrice('9', { label: 'Regular' }),
      printedPrice('11', { label: 'Gluten-free base' }),
    ];
    expect(only(dishAnswerOf('Margherita', sizes)).flags).toEqual(['allergen_claim']);
  });

  it('stores no phone number, address or account, wherever the model put it', () => {
    const phone = '03/123456';
    const dishes = [
      dishAnswerOf(`Order on ${phone}`, '5'),
      dishAnswerOf('Hummus', [printedPrice(phone), printedPrice('70123456'), printedPrice('5')], {
        descriptions: [{ lang: 'en', text: `With pine nuts. Call ${phone} now. Served cold.` }],
        ingredients: ['chickpeas', '@radd_menu'],
        options: [printedPrice('1', { label: `Delivery ${phone}` })],
        diets: [{ tag: 'vegan', words: phone }],
      }),
    ];
    const answer = pageAnswerOf([], {
      currency: 'none',
      categories: [{ names: [{ lang: 'en', text: `Mezza ${phone}` }], dishes }],
      price_notes: ['VAT not included', `WhatsApp ${phone}`],
      unread_lines: ['Hamra Street, Beirut', phone, 'info@example.com', 'Dish of the d…'],
    });
    const page = built(answer);
    expect(JSON.stringify(page)).not.toMatch(/123456|radd_menu|example\.com|Hamra/);
    expect(page.categories[0]?.dishes).toHaveLength(1);
    expect(page.categories[0]?.dishes[0]).toMatchObject({
      names: { en: 'Hummus' },
      descriptions: { en: 'With pine nuts. Served cold.' },
      prices: [{ amount: '5' }],
      options: [],
      ingredients: ['chickpeas'],
      diets: [],
    });
    expect(page.priceNotes).toEqual(['VAT not included']);
    // The price of the dish whose name was dropped is not lost.
    expect(page.unreadLines).toEqual(['Dish of the d…', '5']);
  });

  it('cuts what no menu can hold, and says so', () => {
    const dish = only(
      dishAnswerOf('x'.repeat(500), '5', {
        descriptions: [{ lang: 'en', text: 'y '.repeat(1_400) }],
        options: Array.from({ length: 40 }, (_, i) => printedPrice('1', { label: `Dip ${i}` })),
      }),
    );
    expect(dish.names.en).toHaveLength(120);
    expect(dish.descriptions.en?.length).toBeLessThanOrEqual(1_000);
    expect(dish.options).toHaveLength(30);
    expect(dish.flags).toContain('text_cut');
  });
});

describe('isDifficult: when the stronger model reads the page again', () => {
  const difficult = (answer: MenuPageAnswer) => isDifficult(built(answer), answer);
  const dishes = (unclear: number, total: number) =>
    Array.from({ length: total }, (_, i) =>
      dishAnswerOf(`Dish ${String.fromCharCode(97 + i).repeat(3)}`, i < unclear ? '4..5' : '5'),
    );

  it('is a handwritten or poor page, or more than a fifth of unclear dishes', () => {
    expect(difficult(pageAnswerOf(dishes(0, 5)))).toBe(false);
    expect(difficult(pageAnswerOf(dishes(1, 5)))).toBe(false);
    expect(difficult(pageAnswerOf(dishes(2, 9)))).toBe(true);
    expect(difficult(pageAnswerOf(dishes(0, 5), { handwritten: true }))).toBe(true);
    expect(difficult(pageAnswerOf(dishes(0, 5), { legibility: 'poor' }))).toBe(true);
    expect(difficult(pageAnswerOf(dishes(0, 5), { legibility: 'partly' }))).toBe(false);
  });

  it('is a menu without dishes, and never a cover page', () => {
    expect(difficult(pageAnswerOf([]))).toBe(true);
    const cover = pageAnswerOf([], { is_menu: false });
    expect(difficult(cover)).toBe(false);
    expect(built(cover).flags).toContain('no_dishes');
  });

  it('ignores flags that the stronger model would not change', () => {
    const labelled = dishAnswerOf('Falafel', '5', { diets: [{ tag: 'vegan', words: 'V' }] });
    expect(difficult(pageAnswerOf([labelled]))).toBe(false);
  });
});
