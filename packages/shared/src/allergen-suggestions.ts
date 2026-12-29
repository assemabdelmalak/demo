import { z } from 'zod';

import { canonicalJson } from './allergens.js';
import { ALLERGEN_CODES, SUGGESTED_STATUSES } from './enums.js';
import { LOCALES } from './i18n.js';
import { type LocalizedText } from './localized-text.js';

/**
 * Allergens that AI suggests for a dish (P6-T05, ADR-080, ALLERGEN_SAFETY §3.2). A suggestion is a hint
 * for the owner: it is never a status, never a confirmation and never shown to a diner. No suggestion
 * says nothing either: a model can miss an allergen.
 */

/** A reason is a few words. A longer one is left out, not cut. */
export const SUGGESTION_REASON_MAX = 120;

export const aiAllergenSuggestionSchema = z.object({
  allergen: z.enum(ALLERGEN_CODES),
  status: z.enum(SUGGESTED_STATUSES),
  /** Why, in the console's languages; null when the words could not be used. */
  reason: z.partialRecord(z.enum(LOCALES), z.string()).nullable(),
});
export type AiAllergenSuggestion = z.infer<typeof aiAllergenSuggestionSchema>;

/** What AI is told about a dish. Never what the owner said about its allergens. */
export interface DishToCheck {
  id: string;
  name: LocalizedText;
  description: LocalizedText | null;
  ingredients: readonly LocalizedText[];
  category: LocalizedText;
}

/** Whether both say the same, so that what was suggested for one goes for the other. */
export const sameDishToCheck = (a: DishToCheck, b: DishToCheck): boolean =>
  canonicalJson(a) === canonicalJson(b);
