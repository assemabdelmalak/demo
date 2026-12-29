import { createHash } from 'node:crypto';

import { type AiFeature, type LlmContent, type LlmUsage, NO_USAGE } from '../client/llm-client.js';
import { type MockAnswers } from '../client/mock.js';
import { type DishAnswer, type MenuPageAnswer, type PriceAnswer } from '../import/page-answer.js';
import { type MenuPageInput } from '../import/read-menu-page.js';
import { dishesOf, type RightPage, type RightPrice } from './sample-menu.js';

/**
 * A reader that makes no mistake: it answers from the right answers. It says nothing about how well
 * a model reads. It shows that our own code turns a perfect copy into the right menu, how many
 * dishes the rules flag for nothing, and that the tests themselves work, all at no cost.
 */

/** The plan's guesses for one page, thinking included, until a paid run has measured them. */
export const ASSUMED_USAGE: Readonly<Partial<Record<AiFeature, LlmUsage>>> = {
  'import.read': { ...NO_USAGE, inputTokens: 7_800, outputTokens: 6_500 },
  'import.reread': { ...NO_USAGE, inputTokens: 7_800, outputTokens: 6_500 },
  'import.check': { ...NO_USAGE, inputTokens: 5_800, outputTokens: 1_500 },
};

const priceAnswer = ({ text, currency, label }: RightPrice): PriceAnswer => ({
  label: label ?? '',
  price_text: text,
  currency: currency ?? 'none',
});

const inLanguages = (texts: Partial<Record<string, string>>) =>
  (['ar', 'en', 'fr'] as const).flatMap((lang) => {
    const text = texts[lang];
    return text === undefined ? [] : [{ lang, text }];
  });

export const perfectAnswer = (page: RightPage): MenuPageAnswer => ({
  is_menu: true,
  handwritten: page.handwritten,
  legibility: 'clear',
  currency: page.currency ?? 'none',
  price_notes: page.priceNotes,
  categories: page.categories.map(({ names, dishes }) => ({
    names: inLanguages(names),
    dishes: dishes.map((dish): DishAnswer => ({
      names: inLanguages(dish.names),
      descriptions: inLanguages(dish.descriptions ?? {}),
      prices: dish.prices.map(priceAnswer),
      options: dish.options.map(({ name, price }) => ({
        ...(price ? priceAnswer(price) : { price_text: '', currency: 'none' as const }),
        label: name,
      })),
      ingredients: [],
      diets: [],
      marks: [],
      allergens: dish.allergens.map(({ allergen, status, words }) => ({
        allergen,
        says: status,
        words,
      })),
      handwritten: page.handwritten,
      unsure: [],
    })),
  })),
  unread_lines: [],
});

const perfectCheck = (page: RightPage) => ({
  dishes: dishesOf(page).map(({ names, prices }) => ({
    name: Object.values(names).join(' / '),
    prices: prices.map(({ text }) => text),
  })),
});

const hashOf = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Knows a page by its picture, or by the table inside the request's text. */
export function simulatedAnswers(
  pages: readonly { right: RightPage; input: MenuPageInput }[],
): MockAnswers {
  const byPicture = new Map<string, RightPage>();
  const tables: { csv: string; right: RightPage }[] = [];
  for (const { right, input } of pages) {
    if (input.kind === 'photo') byPicture.set(hashOf(input.jpeg), right);
    else tables.push({ csv: input.csv, right });
  }
  const pageOf = (content: readonly LlmContent[]): RightPage => {
    for (const part of content) {
      const found =
        part.type === 'image'
          ? byPicture.get(hashOf(part.data))
          : tables.find(({ csv }) => part.text.includes(csv))?.right;
      if (found) return found;
    }
    throw new Error('the simulated reader was shown a page that is not one of the samples');
  };
  const answer = (feature: AiFeature, make: (page: RightPage) => unknown) => ({
    [feature]: ({ content }: { content: readonly LlmContent[] }) => ({
      data: make(pageOf(content)),
      usage: ASSUMED_USAGE[feature] ?? NO_USAGE,
    }),
  });
  return {
    ...answer('import.read', perfectAnswer),
    ...answer('import.reread', perfectAnswer),
    ...answer('import.check', perfectCheck),
  };
}
