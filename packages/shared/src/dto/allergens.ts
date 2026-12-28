import { z } from 'zod';

import {
  AI_RUN_FAILURES,
  AI_RUN_STATUSES,
  ALLERGEN_CODES,
  ALLERGEN_STATUSES,
  type AllergenCode,
  SUGGESTED_STATUSES,
  SUGGESTION_SOURCES,
} from '../enums.js';
import { localizedTextSchema } from '../localized-text.js';
import { MAX_ORDERED_IDS } from './menu.js';
import { localizedTextViewSchema } from './restaurants.js';

/**
 * The allergen workflow of a dish (ALLERGEN_SAFETY §3, ADR-039, P2-T07): the owner sets each of
 * the 14 statuses, then confirms all of them at once. Setting never confirms; a confirmation is
 * cleared by any later change to what it vouched for. Every write takes an `Idempotency-Key`.
 */

/** An owner's note on one allergen of a dish, shown verbatim to diners once confirmed. */
export const ALLERGEN_NOTE_MAX = 300;

/** A SHA-256 fingerprint in hex (`allergenBasisHash`). */
const basisHashSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .meta({ description: 'The fingerprint of what a confirmation vouches for (ADR-039)' });

/**
 * What an AI or the import text suggests for one allergen (P6-T05). Never shown to diners and
 * never pre-selected: the owner sets the status themselves.
 */
export const allergenSuggestionSchema = z.object({
  status: z.enum(SUGGESTED_STATUSES),
  source: z.enum(SUGGESTION_SOURCES).nullable(),
  /** Short evidence, e.g. "the description names tahini"; printed words are in their own language. */
  reason: localizedTextViewSchema.nullable(),
  confidence: z.number().meta({ description: 'How sure the suggester is, 0 to 1' }).nullable(),
});
export type AllergenSuggestionView = z.infer<typeof allergenSuggestionSchema>;

/** One of a dish's 14 allergen rows as the owner works on it. */
export const dishAllergenSchema = z.object({
  allergen: z.enum(ALLERGEN_CODES),
  /** The owner's status; diners see it only while the dish's confirmation stands. */
  status: z.enum(ALLERGEN_STATUSES),
  /** When the owner chose the status; null while it has never been chosen (a new dish). */
  statusSetAt: z.iso.datetime().nullable(),
  notes: localizedTextViewSchema.nullable(),
  confirmedAt: z.iso.datetime().nullable(),
  suggestion: allergenSuggestionSchema.nullable(),
});
export type DishAllergenView = z.infer<typeof dishAllergenSchema>;

/** A dish's allergens: the 14 rows in ALLERGEN_SAFETY §1 order, and where its confirmation stands. */
export const dishAllergensSchema = z.object({
  itemId: z.uuid(),
  categoryId: z.uuid(),
  name: localizedTextViewSchema,
  allergens: z.array(dishAllergenSchema),
  /** All 14 statuses chosen explicitly: the dish can be confirmed. */
  allSet: z.boolean(),
  /** The confirmation stands (ADR-039): diners will see these statuses after the next publish. */
  confirmed: z.boolean(),
  allergensConfirmedAt: z.iso.datetime().nullable(),
  /** True until confirmed, and again after any change that cleared the confirmation. */
  allergensNeedReview: z.boolean(),
  /**
   * The last confirmation, kept after a change clears it: set with `confirmed` false means
   * "needs re-confirmation" (ALLERGEN_SAFETY §3.5); null means never confirmed.
   */
  allergensLastConfirmedAt: z.iso.datetime().nullable(),
  /** The dish's version (`contentVersion` of the dish view), to spot an out-of-date copy. */
  contentVersion: z.int(),
  /**
   * The dish's current fingerprint. Confirming sends it back, so nobody confirms a dish that
   * changed after their screen was loaded.
   */
  basisHash: basisHashSchema,
});
export type DishAllergensView = z.infer<typeof dishAllergensSchema>;

export const dishAllergensListSchema = z.object({ items: z.array(dishAllergensSchema) });
export type DishAllergensList = z.infer<typeof dishAllergensListSchema>;

/** The matrix's filters (ALLERGEN_SAFETY §3.8). */
export const ALLERGEN_MATRIX_FILTERS = ['needs_confirmation', 'confirmed', 'has_unknown'] as const;
export type AllergenMatrixFilter = (typeof ALLERGEN_MATRIX_FILTERS)[number];

export const allergenMatrixQuerySchema = z.strictObject({
  filter: z.enum(ALLERGEN_MATRIX_FILTERS).optional(),
});
export type AllergenMatrixQuery = z.infer<typeof allergenMatrixQuerySchema>;

/**
 * Every live dish of a live category, in menu order, with its 14 allergens; and counts over all
 * of them, whatever the filter ("38 of 52 confirmed").
 */
export const allergenMatrixSchema = z.object({
  items: z.array(dishAllergensSchema),
  counts: z.object({
    dishes: z.int(),
    confirmed: z.int(),
    needsConfirmation: z.int(),
    /** Dishes with at least one allergen `unknown`, chosen or not. */
    hasUnknown: z.int(),
  }),
});
export type AllergenMatrix = z.infer<typeof allergenMatrixSchema>;

/** An object with one optional key per allergen code; unknown codes are refused. */
function perAllergen<T extends z.ZodType>(value: T) {
  return z.strictObject(
    Object.fromEntries(ALLERGEN_CODES.map((code) => [code, value.optional()])) as Record<
      AllergenCode,
      z.ZodOptional<T>
    >,
  );
}

/**
 * Sets the statuses and notes it names, and only those (ALLERGEN_SAFETY §3, ADR-039): an allergen
 * left out keeps its status, its note and whether it was chosen. A status sent counts as chosen,
 * `unknown` included. A note of `null` removes it. Never confirms; a change clears a standing
 * confirmation.
 */
export const setDishAllergensSchema = z
  .strictObject({
    statuses: perAllergen(z.enum(ALLERGEN_STATUSES)).optional(),
    notes: perAllergen(localizedTextSchema(ALLERGEN_NOTE_MAX).nullable()).optional(),
  })
  .refine(
    (input) =>
      Object.keys(input.statuses ?? {}).length > 0 || Object.keys(input.notes ?? {}).length > 0,
    { error: 'Set at least one status or note' },
  );
export type SetDishAllergensInput = z.infer<typeof setDishAllergensSchema>;

/**
 * Confirms all 14 statuses as the owner saw them: the acknowledgement of ALLERGEN_SAFETY §3.3 and
 * the dish's `basisHash` from the screen.
 */
export const confirmDishAllergensSchema = z.strictObject({
  acknowledgement: z.literal(true),
  basisHash: basisHashSchema,
});
export type ConfirmDishAllergensInput = z.infer<typeof confirmDishAllergensSchema>;

const dishIdsSchema = z
  .array(z.uuid())
  .min(1)
  .max(MAX_ORDERED_IDS)
  .refine((ids) => new Set(ids).size === ids.length, { error: 'Each dish only once' });

/** One allergen set to one status on several dishes (a matrix column). Never confirms. */
export const bulkSetAllergenSchema = z.strictObject({
  itemIds: dishIdsSchema,
  allergen: z.enum(ALLERGEN_CODES),
  status: z.enum(ALLERGEN_STATUSES),
});
export type BulkSetAllergenInput = z.infer<typeof bulkSetAllergenSchema>;

/**
 * `POST /v1/restaurants/{rid}/allergens/suggest`: AI suggests allergens for these dishes (ADR-080).
 * Nothing of it becomes a status by itself.
 */
export const suggestAllergensSchema = z.strictObject({ itemIds: dishIdsSchema });
export type SuggestAllergensInput = z.infer<typeof suggestAllergensSchema>;

export const allergenSuggestionResultSchema = z.object({
  /** Dishes AI looked at. */
  dishes: z.int(),
  /** Allergens it suggested for them. */
  suggestions: z.int(),
  /** Dishes it was asked about and did not look at, or that changed meanwhile. */
  left: z.int(),
  /** Why it stopped early or left dishes out; null when all went well. */
  failure: z.enum(AI_RUN_FAILURES).nullable(),
});
export type AllergenSuggestionResult = z.infer<typeof allergenSuggestionResultSchema>;

/** `GET /v1/restaurants/{rid}/allergens/suggest/{id}`; kept for a day. */
export const allergenSuggestionRunSchema = z.object({
  id: z.uuid(),
  status: z.enum(AI_RUN_STATUSES),
  /** Null until it is done. */
  result: allergenSuggestionResultSchema.nullable(),
});
export type AllergenSuggestionRun = z.infer<typeof allergenSuggestionRunSchema>;
