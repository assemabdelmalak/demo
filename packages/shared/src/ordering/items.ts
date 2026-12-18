import { z } from 'zod';

import { sessionItemViewSchema, sessionViewSchema } from '../sessions.js';

/**
 * The draft-item routes (P4-T05.a, API §3): a person adds, edits, removes and moves their own
 * lines while they are drafts. Bounds here only keep requests small; quantity and note are checked
 * by `validateOrderLine`, so a phone gets `QTY_RANGE` or `NOTE_TOO_LONG` rather than a generic
 * validation error.
 */

/** A request names at most this many options or ingredients (no dish has nearly as many). */
const MAX_IDS = 50;
const ids = z.array(z.uuid()).max(MAX_IDS);
const quantity = z.int().min(-1000).max(1000);
const note = z.string().max(1000);

/** `POST /v1/public/sessions/{sid}/items`. */
export const addSessionItemBodySchema = z.strictObject({
  menuItemId: z.uuid(),
  /** The chosen size; leave out (or null) for a dish with no sizes. */
  variantId: z.uuid().nullable().optional(),
  quantity,
  optionIds: ids.default([]),
  removedIngredientIds: ids.default([]),
  note: note.nullable().optional(),
});
export type AddSessionItemBody = z.input<typeof addSessionItemBodySchema>;

/** `PATCH /v1/public/sessions/{sid}/items/{itemId}`: what changes; the rest stays as it is. */
export const updateSessionItemBodySchema = z
  .strictObject({
    variantId: z.uuid().nullable().optional(),
    quantity: quantity.optional(),
    optionIds: ids.optional(),
    removedIngredientIds: ids.optional(),
    /** `null` or empty takes the note off. */
    note: note.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    error: 'Send at least one field to change',
  });
export type UpdateSessionItemBody = z.input<typeof updateSessionItemBodySchema>;

/** `POST /v1/public/sessions/{sid}/items/{itemId}/move`: hand a draft to someone else. */
export const moveSessionItemBodySchema = z.strictObject({ toParticipantId: z.uuid() });
export type MoveSessionItemBody = z.input<typeof moveSessionItemBodySchema>;

export const sessionItemParamsSchema = z.strictObject({ sid: z.uuid(), itemId: z.uuid() });

/**
 * What a change answers: the line as it is now and the session's version after it, so the phone
 * confirms its optimistic change (`confirm(version)`, ADR-061).
 */
export const sessionItemResultSchema = z.object({
  session: sessionViewSchema,
  item: sessionItemViewSchema,
});
export type SessionItemResult = z.infer<typeof sessionItemResultSchema>;

/** What a removal answers: the line that is gone and the session's version after it. */
export const sessionItemRemovedResultSchema = z.object({
  session: sessionViewSchema,
  itemId: z.uuid(),
});
export type SessionItemRemovedResult = z.infer<typeof sessionItemRemovedResultSchema>;
