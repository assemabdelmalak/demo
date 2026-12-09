import { z } from 'zod';

import { LOCALES } from '../i18n.js';
import { localizedTextSchema } from '../localized-text.js';
import { availabilityScheduleSchema } from '../menu/schedule.js';
import { localizedTextViewSchema } from './restaurants.js';

/**
 * The menu editor's categories and kitchen stations (P2-T03, ADR-038). Every write takes an
 * `Idempotency-Key`; names are owner-written text in up to three languages.
 */

export const CATEGORY_NAME_MAX = 80;
export const STATION_NAME_MAX = 40;
/** A reorder names every category of the restaurant; far more than any menu has. */
export const MAX_ORDERED_IDS = 500;

const scheduleDescription = 'When the category is offered; null means always';

/** `/restaurants/{rid}/categories/{id}` and `/restaurants/{rid}/kitchen-stations/{id}`. */
export const restaurantChildParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });
export type RestaurantChildParams = z.infer<typeof restaurantChildParamsSchema>;

// ── Kitchen stations ────────────────────────────────────────────────────────────────────────

/** A station of the kitchen (grill, cold, bar), with what is routed to it. */
export const kitchenStationSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
  position: z.int(),
  /** Live categories that send their dishes here. */
  categoryCount: z.int(),
  /** Live dishes routed here directly. */
  itemCount: z.int(),
});
export type KitchenStationView = z.infer<typeof kitchenStationSchema>;

export const kitchenStationListSchema = z.object({ items: z.array(kitchenStationSchema) });
export type KitchenStationList = z.infer<typeof kitchenStationListSchema>;

export const kitchenStationInputSchema = z.strictObject({
  name: localizedTextSchema(STATION_NAME_MAX),
});
export type KitchenStationInput = z.infer<typeof kitchenStationInputSchema>;

// ── Categories ──────────────────────────────────────────────────────────────────────────────

export const menuCategorySchema = z.object({
  id: z.uuid(),
  restaurantId: z.uuid(),
  name: localizedTextViewSchema,
  position: z.int(),
  isVisible: z.boolean(),
  availabilitySchedule: availabilityScheduleSchema
    .meta({ description: scheduleDescription })
    .nullable(),
  kitchenStationId: z.uuid().nullable(),
  /** Live dishes in the category. */
  itemCount: z.int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MenuCategoryView = z.infer<typeof menuCategorySchema>;

export const menuCategoryListSchema = z.object({ items: z.array(menuCategorySchema) });
export type MenuCategoryList = z.infer<typeof menuCategoryListSchema>;

const categoryFields = {
  name: localizedTextSchema(CATEGORY_NAME_MAX),
  isVisible: z.boolean(),
  availabilitySchedule: availabilityScheduleSchema.nullable(),
  kitchenStationId: z.uuid().nullable(),
};

/** A new category goes to the end of the menu; it is visible and always offered by default. */
export const createMenuCategorySchema = z.strictObject({
  name: categoryFields.name,
  isVisible: categoryFields.isVisible.optional(),
  availabilitySchedule: categoryFields.availabilitySchedule.optional(),
  kitchenStationId: categoryFields.kitchenStationId.optional(),
});
export type CreateMenuCategoryInput = z.infer<typeof createMenuCategorySchema>;

/** Any of the fields; a name replaces the whole name, every language at once. */
export const updateMenuCategorySchema = z
  .strictObject(categoryFields)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { error: 'Change at least one field' });
export type UpdateMenuCategoryInput = z.infer<typeof updateMenuCategorySchema>;

/** Every live category of the restaurant, each once, in the new order. */
export const reorderMenuCategoriesSchema = z.strictObject({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(MAX_ORDERED_IDS)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Each category only once' }),
});
export type ReorderMenuCategoriesInput = z.infer<typeof reorderMenuCategoriesSchema>;

/** Deleting a category that has dishes needs another category to move them to. */
export const deleteMenuCategoryQuerySchema = z.strictObject({
  moveItemsTo: z.uuid().optional(),
});
export type DeleteMenuCategoryQuery = z.infer<typeof deleteMenuCategoryQuerySchema>;

// ── The draft menu ──────────────────────────────────────────────────────────────────────────

/**
 * Everything the menu editor shows (`GET /restaurants/{rid}/menu`), in menu order. It grows with
 * each task: dishes in P2-T04, options in P2-T05.
 */
export const menuDraftSchema = z.object({
  restaurantId: z.uuid(),
  defaultLocale: z.enum(LOCALES),
  enabledLocales: z.array(z.enum(LOCALES)),
  categories: z.array(menuCategorySchema),
  kitchenStations: z.array(kitchenStationSchema),
});
export type MenuDraft = z.infer<typeof menuDraftSchema>;
