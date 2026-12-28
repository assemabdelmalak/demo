import { ALLERGEN_CODES, allergenName } from '@radd/shared';

import { type LlmRequest } from '../client/llm-client.js';
import { type MockAnswers } from '../client/mock.js';
import { type DishQuestion } from '../prompts/allergens.v1.js';
import { namedAllergens } from '../safety/translated-claims.js';
import { type AllergenAnswer } from './allergen-answer.js';

export function dishesIn({ content }: LlmRequest): DishQuestion[] {
  const [part] = content;
  const json =
    part?.type === 'text' ? /<dishes>\n(.*)\n<\/dishes>/su.exec(part.text)?.[1] : undefined;
  return JSON.parse(json ?? '[]') as DishQuestion[];
}

/** What the stand-in suggests when `AI_PROVIDER=mock`: the allergens that the dish's own words name. */
export const STAND_IN_ALLERGENS: MockAnswers = {
  'allergens.suggest': (request) => ({
    data: {
      dishes: dishesIn(request).map(({ id, name, description = {}, ingredients = [] }) => {
        const words = [name, description, ...ingredients].flatMap((text) => Object.values(text));
        const named = namedAllergens(words.join('\n'));
        return {
          id,
          suggestions: ALLERGEN_CODES.filter((code) => named.has(code)).map((allergen) => ({
            allergen,
            status: 'contains' as const,
            reason_en: `Sample reason: the menu names ${allergenName(allergen, 'en')}`,
            reason_ar: `سبب تجريبي: القائمة تذكر ${allergenName(allergen, 'ar')}`,
          })),
        };
      }),
    } satisfies AllergenAnswer,
  }),
};
