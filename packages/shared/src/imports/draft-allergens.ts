import { type AiAllergenSuggestion, type DishToCheck } from '../allergen-suggestions.js';
import {
  ALLERGEN_CODES,
  SUGGESTED_STATUSES,
  type AllergenCode,
  type SuggestedStatus,
} from '../enums.js';
import { type LocalizedText } from '../localized-text.js';
import { type ImportDraft, type ImportDraftDish, printedText } from './draft.js';

/** The allergens AI suggests for the dishes of an import's draft (P6-T05, ADR-080). */

/** Dishes AI has not looked at yet. One that is left out needs no look. */
export function draftDishesToCheck({ categories }: ImportDraft): DishToCheck[] {
  return categories.flatMap(({ name: category, dishes }) =>
    dishes.flatMap(({ id, name, description, ingredients, suggestions, decision }) =>
      suggestions !== null || decision === 'left_out'
        ? []
        : [{ id, name, description, ingredients, category }],
    ),
  );
}

/** The draft with what was suggested for each dish that was answered: for some, nothing. */
export function withSuggestions(
  draft: ImportDraft,
  answered: ReadonlyMap<string, readonly AiAllergenSuggestion[]>,
): ImportDraft {
  return {
    ...draft,
    categories: draft.categories.map((category) => ({
      ...category,
      dishes: category.dishes.map((dish) => {
        const suggestions = answered.get(dish.id);
        return suggestions ? { ...dish, suggestions: [...suggestions] } : dish;
      }),
    })),
  };
}

export interface DraftAllergenHint {
  allergen: AllergenCode;
  status: SuggestedStatus;
  /** Printed on the menu, or suggested by AI. */
  source: 'import_text' | 'ai';
  /** The printed words, or AI's reason. */
  reason: LocalizedText | null;
}

/**
 * What an imported dish will suggest to its owner, one line an allergen: the stricter of what the menu
 * prints and what AI suggests, and the printed one when both say the same. Never a status, and no line
 * for an allergen says nothing about it (ALLERGEN_SAFETY §3.2).
 */
export function draftAllergenHints({
  name,
  allergens,
  suggestions,
}: Pick<ImportDraftDish, 'name' | 'allergens' | 'suggestions'>): DraftAllergenHint[] {
  const all: DraftAllergenHint[] = [
    ...allergens.map(({ allergen, status, words }) => ({
      allergen,
      status,
      source: 'import_text' as const,
      reason: words ? printedText(words, name) : null,
    })),
    ...(suggestions ?? []).map((suggestion) => ({ ...suggestion, source: 'ai' as const })),
  ];
  return ALLERGEN_CODES.flatMap((code) => {
    const about = all.filter(({ allergen }) => allergen === code);
    const strictest = SUGGESTED_STATUSES.find((status) =>
      about.some((one) => one.status === status),
    );
    return about.find(({ status }) => status === strictest) ?? [];
  });
}
