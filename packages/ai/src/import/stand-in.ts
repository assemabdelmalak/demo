import { type LlmRequest } from '../client/llm-client.js';
import { type MockAnswer, type MockAnswers } from '../client/mock.js';
import {
  type DishAnswer,
  type MenuPageAnswer,
  type PriceCheckAnswer,
  type PriceAnswer,
} from './page-answer.js';

/**
 * What the stand-in reads from every page when `AI_PROVIDER=mock`: a small menu in both languages
 * with one of each thing a person has to look at, for developers and browser tests.
 */

const usd = (price_text: string, label = ''): PriceAnswer => ({
  label,
  price_text,
  currency: 'USD',
});
const dish = (
  en: string,
  ar: string,
  prices: PriceAnswer[],
  more: Partial<DishAnswer> = {},
): DishAnswer => ({
  names: [
    { lang: 'en', text: en },
    { lang: 'ar', text: ar },
  ],
  descriptions: [],
  prices,
  options: [],
  ingredients: [],
  diets: [],
  marks: [],
  allergens: [],
  handwritten: false,
  unsure: [],
  ...more,
});

const PAGE: MenuPageAnswer = {
  is_menu: true,
  handwritten: false,
  legibility: 'clear',
  currency: 'USD',
  price_notes: [],
  categories: [
    {
      names: [
        { lang: 'en', text: 'Cold mezza' },
        { lang: 'ar', text: 'مازة باردة' },
      ],
      dishes: [
        dish('Hummus', 'حمّص', [usd('$4.50')], {
          descriptions: [{ lang: 'en', text: 'Chickpeas, tahini and lemon' }],
          ingredients: ['Chickpeas', 'tahini', 'lemon'],
        }),
        dish('Moutabal', 'متبّل', [usd('$5.00')]),
        dish('Fattoush', 'فتّوش', [usd('$6.00')], {
          descriptions: [{ lang: 'ar', text: 'خضار، خبز محمّص، دبس رمان' }],
        }),
        dish('Tabbouleh', 'تبّولة', [usd('$5.50')]),
        // The second reader reads 4.00.
        dish('Labneh', 'لبنة', [usd('$4.80')]),
        dish('Vine leaves', 'ورق عنب', [usd('$5.50')], {
          diets: [{ tag: 'vegan', words: '(V)' }],
        }),
      ],
    },
    {
      names: [
        { lang: 'en', text: 'Drinks' },
        { lang: 'ar', text: 'مشروبات' },
      ],
      dishes: [
        dish('Lemonade', 'ليموناضة', [usd('$3', 'Small'), usd('$4.50', 'Large')]),
        dish('Ayran', 'عيران', [usd('$2')]),
      ],
    },
  ],
  unread_lines: [],
};

const check = ({ categories }: MenuPageAnswer): PriceCheckAnswer => ({
  dishes: categories.flatMap(({ dishes }) =>
    dishes.map(({ names, prices }) => {
      const name = names.map(({ text }) => text).join(' / ');
      return {
        name,
        prices: name.startsWith('Labneh') ? ['$4.00'] : prices.map((price) => price.price_text),
      };
    }),
  ),
});

/** A CSV file with this in it cannot be read: how a browser test gets a page that fails. */
export const STAND_IN_UNREADABLE = 'stand-in: unreadable';

/** A CSV file with this in it reads as a handwritten page. */
export const STAND_IN_HANDWRITTEN = 'stand-in: handwritten';

/** A CSV file with this in it reads as a menu in pounds without zeros or a currency, "450" for 450,000. */
export const STAND_IN_POUNDS = 'stand-in: pounds';

const bare = (price_text: string): PriceAnswer => ({ label: '', price_text, currency: 'none' });

const POUNDS: MenuPageAnswer = {
  ...PAGE,
  currency: 'none',
  categories: [
    {
      names: [
        { lang: 'en', text: 'Grills' },
        { lang: 'ar', text: 'مشاوي' },
      ],
      dishes: [
        dish('Shish taouk', 'شيش طاووق', [bare('895')]),
        dish('Kafta', 'كفتة', [bare('1,790')]),
      ],
    },
  ],
};

const says = ({ content }: LlmRequest, words: string) =>
  content.some((part) => part.type === 'text' && part.text.includes(words));

const read = (request: LlmRequest): MockAnswer => {
  if (says(request, STAND_IN_UNREADABLE)) return { fail: 'refusal' };
  if (says(request, STAND_IN_HANDWRITTEN)) return { data: { ...PAGE, handwritten: true } };
  return { data: says(request, STAND_IN_POUNDS) ? POUNDS : PAGE };
};

export const STAND_IN_PAGE_ANSWERS: MockAnswers = {
  'import.read': read,
  'import.reread': read,
  'import.check': (request) => ({ data: check(says(request, STAND_IN_POUNDS) ? POUNDS : PAGE) }),
};
