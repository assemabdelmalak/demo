import { type DishAnswer, type MenuPageAnswer, type PriceAnswer } from '../page-answer.js';

/** Builders for tests: an answer with nothing special about it, and what the test changes. */

export const printedPrice = (
  price_text: string,
  change: Partial<PriceAnswer> = {},
): PriceAnswer => ({ label: '', price_text, currency: 'none', ...change });

export const dishAnswerOf = (
  name: string,
  price: string | PriceAnswer[],
  change: Partial<DishAnswer> = {},
): DishAnswer => ({
  names: [{ lang: 'en', text: name }],
  descriptions: [],
  prices: typeof price === 'string' ? [printedPrice(price)] : price,
  options: [],
  ingredients: [],
  diets: [],
  marks: [],
  allergens: [],
  handwritten: false,
  unsure: [],
  ...change,
});

export const pageAnswerOf = (
  dishes: DishAnswer[],
  change: Partial<MenuPageAnswer> = {},
): MenuPageAnswer => ({
  is_menu: true,
  handwritten: false,
  legibility: 'clear',
  currency: 'USD',
  price_notes: [],
  categories: [{ names: [{ lang: 'en', text: 'Mezza' }], dishes }],
  unread_lines: [],
  ...change,
});

/** The second reader's answer when it reads the same as the first. */
export const checkOf = (page: MenuPageAnswer) => ({
  dishes: page.categories.flatMap(({ dishes }) =>
    dishes.map((dish) => ({
      name: dish.names.map(({ text }) => text).join(' / '),
      prices: dish.prices.map(({ price_text }) => price_text),
    })),
  ),
});
