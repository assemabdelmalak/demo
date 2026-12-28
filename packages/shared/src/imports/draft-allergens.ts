import { type AiAllergenSuggestion, type DishToCheck } from '../allergen-suggestions.js';
import { type ImportDraft } from './draft.js';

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
