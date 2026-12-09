import { z } from 'zod';

import { CURRENCIES, DIET_TAGS, ITEM_TAGS } from '../enums.js';
import { LOCALES } from '../i18n.js';
import { localizedTextSchema } from '../localized-text.js';
import { MAX_VARIANTS } from '../menu/rules.js';
import { availabilityScheduleSchema } from '../menu/schedule.js';
import { MAX_PRICE_MINOR } from '../money/money.js';
import { imageViewSchema } from './assets.js';
import { localizedTextViewSchema } from './restaurants.js';

/**
 * The menu editor: categories and kitchen stations (P2-T03), dishes and their sizes (P2-T04),
 * ADR-038. Every write takes an `Idempotency-Key`; names are owner-written text in up to three
 * languages.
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

// ── Dishes ──────────────────────────────────────────────────────────────────────────────────

export const ITEM_NAME_MAX = 120;
export const ITEM_DESCRIPTION_MAX = 1000;
export const VARIANT_NAME_MAX = 60;
export const MAX_SPICE_LEVEL = 3;
export const MAX_CALORIES = 10_000;
export const MAX_PREP_MINUTES = 600;

/** `/restaurants/{rid}/categories/{id}/items/order`. */
export const categoryItemsParamsSchema = restaurantChildParamsSchema;

/**
 * Minor units of the restaurant's base currency (USD cents, whole pounds). This bound only keeps
 * a value inside the database column; the currency's own limit and the "above 0 unless free"
 * rule are `dishPriceIssues`, which the API applies with the restaurant's currency.
 */
const priceMinorSchema = z
  .int()
  .min(0)
  .max(MAX_PRICE_MINOR.LBP)
  .meta({ description: "Minor units of the restaurant's base currency: USD cents or whole LBP" });

/** Each value once, kept in the enum's order so equal sets compare equal. */
function tagSet<T extends string>(values: readonly [T, ...T[]]) {
  const order = new Map<string, number>(values.map((value, index) => [value, index]));
  return z
    .array(z.enum(values))
    .max(values.length)
    .refine((tags) => new Set(tags).size === tags.length, { error: 'Each tag only once' })
    .overwrite((tags) => [...tags].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)));
}

/** A size or portion of a dish; with sizes, a diner picks one and pays its price. */
export const menuItemVariantSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
  priceMinor: z.int(),
  position: z.int(),
  isDefault: z.boolean(),
});
export type MenuItemVariantView = z.infer<typeof menuItemVariantSchema>;

export const menuItemSchema = z.object({
  id: z.uuid(),
  restaurantId: z.uuid(),
  categoryId: z.uuid(),
  name: localizedTextViewSchema,
  description: localizedTextViewSchema.nullable(),
  /** Order within its category. */
  position: z.int(),
  /** The price when the dish has no sizes; ignored when it has. */
  basePriceMinor: z.int(),
  /** In menu order; empty when the dish has one price. */
  variants: z.array(menuItemVariantSchema),
  imageAssetId: z.uuid().nullable(),
  /** The photo when it can be shown (processed and not deleted); null otherwise. */
  image: imageViewSchema.nullable(),
  /** The "86" switch: false while the kitchen has run out. */
  isAvailable: z.boolean(),
  isVisible: z.boolean(),
  availabilitySchedule: availabilityScheduleSchema
    .meta({ description: 'When the dish is offered; null means whenever its category is' })
    .nullable(),
  spiceLevel: z.int().nullable(),
  calories: z.int().nullable(),
  prepMinutes: z.int().nullable(),
  dietTags: z.array(z.enum(DIET_TAGS)),
  itemTags: z.array(z.enum(ITEM_TAGS)),
  kitchenStationId: z.uuid().nullable(),
  /** Set while the owner's allergen confirmation stands (ALLERGEN_SAFETY §3). */
  allergensConfirmedAt: z.iso.datetime().nullable(),
  /** True until confirmed, and again after any change that invalidates the confirmation. */
  allergensNeedReview: z.boolean(),
  /** Bumped by every change a diner can see. */
  contentVersion: z.int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MenuItemView = z.infer<typeof menuItemSchema>;

export const menuItemListSchema = z.object({ items: z.array(menuItemSchema) });
export type MenuItemList = z.infer<typeof menuItemListSchema>;

const newVariantSchema = z.strictObject({
  name: localizedTextSchema(VARIANT_NAME_MAX),
  priceMinor: priceMinorSchema,
  isDefault: z.boolean(),
});

const itemFields = {
  categoryId: z.uuid(),
  name: localizedTextSchema(ITEM_NAME_MAX),
  description: localizedTextSchema(ITEM_DESCRIPTION_MAX).nullable(),
  basePriceMinor: priceMinorSchema,
  imageAssetId: z.uuid().nullable(),
  isAvailable: z.boolean(),
  isVisible: z.boolean(),
  availabilitySchedule: availabilityScheduleSchema.nullable(),
  spiceLevel: z.int().min(0).max(MAX_SPICE_LEVEL).nullable(),
  calories: z.int().min(0).max(MAX_CALORIES).nullable(),
  prepMinutes: z.int().min(0).max(MAX_PREP_MINUTES).nullable(),
  dietTags: tagSet(DIET_TAGS),
  itemTags: tagSet(ITEM_TAGS),
  kitchenStationId: z.uuid().nullable(),
};

/**
 * A new dish at the end of its category, available and visible unless told otherwise, with 14
 * allergens set to unknown and unconfirmed (ALLERGEN_SAFETY §3.1). Sizes may come with it; the
 * base price then defaults to 0 and is ignored.
 */
export const createMenuItemSchema = z.strictObject({
  categoryId: itemFields.categoryId,
  name: itemFields.name,
  basePriceMinor: itemFields.basePriceMinor.optional(),
  description: itemFields.description.optional(),
  imageAssetId: itemFields.imageAssetId.optional(),
  isAvailable: itemFields.isAvailable.optional(),
  isVisible: itemFields.isVisible.optional(),
  availabilitySchedule: itemFields.availabilitySchedule.optional(),
  spiceLevel: itemFields.spiceLevel.optional(),
  calories: itemFields.calories.optional(),
  prepMinutes: itemFields.prepMinutes.optional(),
  dietTags: itemFields.dietTags.optional(),
  itemTags: itemFields.itemTags.optional(),
  kitchenStationId: itemFields.kitchenStationId.optional(),
  variants: z.array(newVariantSchema).max(MAX_VARIANTS).optional(),
});
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;

/**
 * The dish's whole list of sizes, in menu order; an empty list means one price. A size with an
 * `id` keeps it (orders placed with that size stay linked to it); one without is new; a size
 * left out is deleted.
 */
const variantListSchema = z
  .array(newVariantSchema.extend({ id: z.uuid().optional() }))
  .max(MAX_VARIANTS)
  .refine(
    (variants) => {
      const ids = variants.flatMap((variant) => (variant.id ? [variant.id] : []));
      return new Set(ids).size === ids.length;
    },
    { error: 'Each size only once' },
  );

/**
 * Any of the fields; text replaces the whole field, every language at once. A new `categoryId`
 * moves the dish to the end of that category. `variants` replaces the sizes as
 * `PUT …/variants` does, in the same save, so the price rule is checked on the dish as it will
 * be (turning a dish with sizes into a free one, for instance).
 */
export const updateMenuItemSchema = z
  .strictObject({ ...itemFields, variants: variantListSchema })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { error: 'Change at least one field' });
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

export const replaceMenuItemVariantsSchema = z.strictObject({ variants: variantListSchema });
export type ReplaceMenuItemVariantsInput = z.infer<typeof replaceMenuItemVariantsSchema>;

/** Every live dish of the category, each once, in the new order. */
export const reorderMenuItemsSchema = z.strictObject({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(MAX_ORDERED_IDS)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Each dish only once' }),
});
export type ReorderMenuItemsInput = z.infer<typeof reorderMenuItemsSchema>;

/** `86` marks dishes sold out for now; `un86` brings them back. */
export const MENU_ITEM_BULK_ACTIONS = ['hide', 'show', '86', 'un86', 'move'] as const;
export type MenuItemBulkAction = (typeof MENU_ITEM_BULK_ACTIONS)[number];

/** One action on several dishes; `move` takes `categoryId` and puts them at its end in order. */
export const bulkMenuItemsSchema = z
  .strictObject({
    ids: z
      .array(z.uuid())
      .min(1)
      .max(MAX_ORDERED_IDS)
      .refine((ids) => new Set(ids).size === ids.length, { error: 'Each dish only once' }),
    action: z.enum(MENU_ITEM_BULK_ACTIONS),
    categoryId: z.uuid().optional(),
  })
  .refine((input) => (input.action === 'move') === (input.categoryId !== undefined), {
    error: 'Moving needs a category; other actions take none',
    path: ['categoryId'],
  });
export type BulkMenuItemsInput = z.infer<typeof bulkMenuItemsSchema>;

/** The "86" switch for one dish (staff may use it too). */
export const menuItemAvailabilitySchema = z.strictObject({ isAvailable: z.boolean() });
export type MenuItemAvailabilityInput = z.infer<typeof menuItemAvailabilitySchema>;

// ── The draft menu ──────────────────────────────────────────────────────────────────────────

/**
 * Everything the menu editor shows (`GET /restaurants/{rid}/menu`), in menu order. It grows with
 * each task: options arrive in P2-T05.
 */
export const menuDraftSchema = z.object({
  restaurantId: z.uuid(),
  defaultLocale: z.enum(LOCALES),
  enabledLocales: z.array(z.enum(LOCALES)),
  /** Prices are minor units of this currency. */
  baseCurrency: z.enum(CURRENCIES),
  categories: z.array(menuCategorySchema),
  /** Every live dish, by category in menu order, then by position. */
  items: z.array(menuItemSchema),
  kitchenStations: z.array(kitchenStationSchema),
});
export type MenuDraft = z.infer<typeof menuDraftSchema>;
