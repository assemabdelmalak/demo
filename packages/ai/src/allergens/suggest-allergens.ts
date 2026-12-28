import {
  type AiAllergenSuggestion,
  ALLERGEN_CODES,
  type DishToCheck,
  type LocalizedText,
  SUGGESTION_REASON_MAX,
} from '@radd/shared';

import {
  type AiCall,
  type AiFailure,
  Asker,
  type AskerOptions,
  eachBatch,
  failed,
} from '../client/ask.js';
import { cleanText, holdsContact } from '../import/clean-text.js';
import { ALLERGENS_SYSTEM, allergensRequest, type DishQuestion } from '../prompts/allergens.v1.js';
import { holdsAllergenClaim } from '../safety/allergen-claims.js';
import { type AllergenAnswer, allergenAnswer } from './allergen-answer.js';

export interface SuggestAllergensOptions extends AskerOptions {
  dishes: readonly DishToCheck[];
}

export interface AllergenSuggestions {
  calls: AiCall[];
  /** For each dish the model looked at, what it suggests: for some, nothing. */
  answered: Map<string, AiAllergenSuggestion[]>;
  /** The first thing that stopped a part of it; what else was answered counts all the same. */
  failure: AiFailure | null;
}

/** For one request: well inside its room for an answer, the model's thinking included. */
const BATCH_DISHES = 25;
const BATCH_CHARACTERS = 8_000;

const ARABIC = /\p{Script=Arabic}/u;
const LATIN = /\p{Script=Latin}/u;

/**
 * The reason as it may be shown, or nothing. A reason that cannot be used never takes its suggestion
 * with it: a hint without a reason is still a careful one.
 */
function reasonOf({
  reason_en: en,
  reason_ar: ar,
}: {
  reason_en: string;
  reason_ar: string;
}): LocalizedText | null {
  const usable = (given: string, script: RegExp) => {
    const text = cleanText(given);
    const wrong =
      !script.test(text) ||
      text.length > SUGGESTION_REASON_MAX ||
      holdsAllergenClaim(text) ||
      holdsContact(text);
    return wrong ? null : text;
  };
  const [english, arabic] = [usable(en, LATIN), usable(ar, ARABIC)];
  if (!english && !arabic) return null;
  return { ...(english ? { en: english } : {}), ...(arabic ? { ar: arabic } : {}) };
}

/** Each allergen once, in the usual order; named twice, the more careful status counts. */
function suggestionsOf(
  given: AllergenAnswer['dishes'][number]['suggestions'],
): AiAllergenSuggestion[] {
  return ALLERGEN_CODES.flatMap((allergen) => {
    const own = given.filter((one) => one.allergen === allergen);
    const best = own.find(({ status }) => status === 'contains') ?? own[0];
    return best ? [{ allergen, status: best.status, reason: reasonOf(best) }] : [];
  });
}

const hasText = (text: LocalizedText | null): text is LocalizedText =>
  text !== null && Object.values(text).some((words) => words !== '');

function inBatches(questions: readonly DishQuestion[]): DishQuestion[][] {
  const batches: DishQuestion[][] = [];
  let characters = Infinity;
  for (const question of questions) {
    const own = JSON.stringify(question).length;
    if (characters + own > BATCH_CHARACTERS || batches.at(-1)?.length === BATCH_DISHES) {
      batches.push([]);
      characters = 0;
    }
    batches.at(-1)?.push(question);
    characters += own;
  }
  return batches;
}

/**
 * Asks which allergens dishes contain or may contain (ADR-080). The answer is a hint for the owner and
 * nothing else: the format has no way to say that a dish is without an allergen, and a dish the model
 * left out is missing from `answered`, never taken for one with nothing to point out.
 */
export async function suggestAllergens(
  options: SuggestAllergensOptions,
): Promise<AllergenSuggestions> {
  const asker = new Asker(options);
  const answered: AllergenSuggestions['answered'] = new Map();
  const dishIds = new Map<string, string>();
  const questions = options.dishes.map(
    ({ id, name, description, ingredients, category }, index) => {
      const own = String(index + 1);
      dishIds.set(own, id);
      return {
        id: own,
        ...(hasText(category) ? { category } : {}),
        name,
        ...(hasText(description) ? { description } : {}),
        ...(ingredients.length > 0 ? { ingredients } : {}),
      } satisfies DishQuestion;
    },
  );

  const failure = await eachBatch(inBatches(questions), async (batch) => {
    const asked = await asker.ask(
      'allergens.suggest',
      ALLERGENS_SYSTEM,
      [{ type: 'text', text: allergensRequest(batch) }],
      allergenAnswer,
    );
    if ('error' in asked) return failed(asked.error);
    for (const { id: own } of batch) {
      const id = dishIds.get(own);
      const entries = asked.data.dishes.filter((dish) => dish.id === own);
      if (id === undefined || entries.length === 0) continue;
      answered.set(id, suggestionsOf(entries.flatMap(({ suggestions }) => suggestions)));
    }
    return null;
  });
  return { calls: asker.calls, answered, failure };
}
