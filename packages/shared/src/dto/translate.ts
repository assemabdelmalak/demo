import { z } from 'zod';

import { AI_RUN_FAILURES, AI_RUN_STATUSES } from '../enums.js';
import { LOCALES } from '../i18n.js';
import { localeListSchema, localizedTextSchema } from '../localized-text.js';
import { TRANSLATED_FIELDS, translationMetaSchema } from '../translation/meta.js';
import { ITEM_DESCRIPTION_MAX, ITEM_NAME_MAX, MAX_ORDERED_IDS } from './menu.js';
import { localizedTextViewSchema } from './restaurants.js';
import { nullableText } from './view.js';

/** Translating a menu with AI, and the owner's glossary (P6-T04.a, ADR-079). */

const idsSchema = z
  .array(z.uuid())
  .min(1)
  .max(MAX_ORDERED_IDS)
  .refine((ids) => new Set(ids).size === ids.length, { error: 'Name each one once' });

/**
 * `POST /v1/restaurants/{rid}/translate`: fills what is empty, never what is written. Dishes, whole
 * categories, or the whole menu when neither is named.
 */
export const translateMenuSchema = z.strictObject({
  itemIds: idsSchema.optional(),
  /** Each with its dishes. */
  categoryIds: idsSchema.optional(),
  /** Languages the restaurant has switched on. */
  targetLocales: localeListSchema,
  /**
   * Also translate descriptions and ingredients of dishes whose allergens are confirmed. That asks for
   * those dishes to be confirmed again, so say how many first.
   */
  clearConfirmations: z.boolean().default(false),
});
export type TranslateMenuInput = z.infer<typeof translateMenuSchema>;

export const translationResultSchema = z.object({
  /** Texts filled in; a text in two languages counts twice. */
  translated: z.int(),
  /** Asked for and still empty: refused by our checks, not answered, or changed meanwhile. */
  left: z.int(),
  /** Dishes with a description or ingredients that wait because their allergens are confirmed. */
  confirmedDishes: z.int(),
  /** Why it stopped early or left something out; null when all went well. */
  failure: z.enum(AI_RUN_FAILURES).nullable(),
});
export type TranslationResult = z.infer<typeof translationResultSchema>;

/** `GET /v1/restaurants/{rid}/translate/{id}`; kept for a day. */
export const translationRunSchema = z.object({
  id: z.uuid(),
  status: z.enum(AI_RUN_STATUSES),
  /** Null until it is done. */
  result: translationResultSchema.nullable(),
});
export type TranslationRun = z.infer<typeof translationRunSchema>;

/** What carries marks: a category, a dish, or a group of options. */
export const TRANSLATED_ENTITIES = ['category', 'item', 'group'] as const;
export type TranslatedEntityKind = (typeof TRANSLATED_ENTITIES)[number];

/** More than any list of sizes, ingredients or options holds. */
const MAX_SEEN_WORDS = 100;

/**
 * `POST /v1/restaurants/{rid}/translate/accept`, "Looks right" (P6-T04.b): a person read what AI wrote in one
 * language, and it is theirs from now on. `seen` holds the words they read, field by field: a list
 * whole, in its order, with an empty text where a name is missing.
 */
export const acceptTranslationSchema = z.strictObject({
  of: z.enum(TRANSLATED_ENTITIES),
  id: z.uuid(),
  locale: z.enum(LOCALES),
  seen: z
    .partialRecord(
      z.enum(TRANSLATED_FIELDS),
      z.array(z.string().max(ITEM_DESCRIPTION_MAX)).min(1).max(MAX_SEEN_WORDS),
    )
    .refine((seen) => Object.keys(seen).length > 0, { error: 'Name at least one text' }),
});
export type AcceptTranslationInput = z.infer<typeof acceptTranslationSchema>;

/** The marks that are left. */
export const acceptedTranslationSchema = z.object({ translationMeta: translationMetaSchema });
export type AcceptedTranslation = z.infer<typeof acceptedTranslationSchema>;

export const GLOSSARY_MAX_TERMS = 200;
export const GLOSSARY_NOTES_MAX = 200;

/** One word or name as the restaurant writes it. In one language only: keep it as it is. */
const glossaryTermSchema = z.strictObject({
  term: localizedTextSchema(ITEM_NAME_MAX),
  notes: z.string().trim().min(1).max(GLOSSARY_NOTES_MAX).nullable(),
});

/** `PUT /v1/restaurants/{rid}/glossary`: the whole list, in order. */
export const glossaryInputSchema = z.strictObject({
  terms: z
    .array(glossaryTermSchema)
    .max(GLOSSARY_MAX_TERMS)
    .superRefine((terms, context) => {
      for (const locale of LOCALES) {
        const seen = new Set<string>();
        terms.forEach(({ term }, index) => {
          const text = term[locale]?.toLocaleLowerCase(locale);
          if (text === undefined) return;
          if (seen.has(text)) {
            context.addIssue({
              code: 'custom',
              path: [index, 'term', locale],
              message: 'This word is in the list already',
            });
          }
          seen.add(text);
        });
      }
    }),
});
export type GlossaryInput = z.infer<typeof glossaryInputSchema>;

export const glossarySchema = z.object({
  terms: z.array(
    z.object({ term: localizedTextViewSchema, notes: nullableText('A hint for the translation') }),
  ),
});
export type Glossary = z.infer<typeof glossarySchema>;
export type GlossaryTerm = Glossary['terms'][number];
