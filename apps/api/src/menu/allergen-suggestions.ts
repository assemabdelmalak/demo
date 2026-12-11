import { type AllergenSuggestionInput } from '@radd/db';

/**
 * Where allergen suggestions come from (ALLERGEN_SAFETY §3.2, AI_ARCHITECTURE B7.5). Suggestions
 * are stored beside the owner's statuses and never become one by themselves: the owner taps a
 * suggestion to accept it or sets the status by hand, then confirms.
 */
export abstract class AllergenSuggester {
  /** Suggestions per dish ID; a dish with none may be left out. */
  abstract suggest(
    restaurantId: string,
    itemIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly AllergenSuggestionInput[]>>;
}

/**
 * The stub until P6-T05 brings the AI source: it suggests nothing. It is also what a restaurant
 * gets with AI switched off, so the allergen workflow never depends on AI (CLAUDE §3.4).
 */
export class NoAllergenSuggestions extends AllergenSuggester {
  suggest(): Promise<ReadonlyMap<string, readonly AllergenSuggestionInput[]>> {
    return Promise.resolve(new Map());
  }
}
