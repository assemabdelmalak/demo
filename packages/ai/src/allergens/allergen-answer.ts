import { z } from 'zod';

import { ALLERGEN_CODES, SUGGESTED_STATUSES } from '@radd/shared';

/** What the model gives back: one entry for each dish it was asked about (ADR-080). */
export const allergenAnswer = z.object({
  dishes: z.array(
    z.object({
      id: z.string().describe('The id of the dish, as given'),
      suggestions: z.array(
        z.object({
          allergen: z.enum(ALLERGEN_CODES),
          status: z.enum(SUGGESTED_STATUSES),
          reason_en: z.string().describe('At most 12 words, in English'),
          reason_ar: z.string().describe('The same in Arabic'),
        }),
      ),
    }),
  ),
});
export type AllergenAnswer = z.infer<typeof allergenAnswer>;
