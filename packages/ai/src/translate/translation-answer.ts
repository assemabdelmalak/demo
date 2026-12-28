import { z } from 'zod';

import { LOCALES } from '@radd/shared';

/** What the model gives back: one entry for each text and language it was asked for (ADR-079). */
export const translationAnswer = z.object({
  translations: z.array(
    z.object({
      id: z.string().describe('The id of the text, as given'),
      lang: z.enum(LOCALES),
      text: z.string().describe('The translation alone'),
    }),
  ),
});
export type TranslationAnswer = z.infer<typeof translationAnswer>;
