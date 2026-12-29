import { z } from 'zod';

import { ALLERGEN_CODES, CURRENCIES, DIET_TAGS, ITEM_TAGS } from '../enums.js';
import { LOCALES } from '../i18n.js';
import { localizedTextSchema } from '../localized-text.js';
import {
  MAX_INGREDIENTS,
  MAX_ITEM_MODIFIER_GROUPS,
  MAX_MODIFIER_OPTIONS,
  MAX_VARIANTS,
} from '../menu/rules.js';
import { availabilityScheduleSchema } from '../menu/schedule.js';
import { MAX_PRICE_MINOR } from '../money/money.js';
import { translationMetaSchema } from '../translation/meta.js';
import { imageViewSchema } from './assets.js';
import { localizedTextViewSchema } from './restaurants.js';

/**
 * The menu editor: categories and kitchen stations (P2-T03), dishes and their sizes (P2-T04),
 * groups of options (P2-T05) and ingredients (P2-T06), ADR-038. Every write takes an `Idempotency-Key`; names are owner-written text in up to three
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
  /** Languages AI wrote and nobody changed since (ADR-079). */
  translationMeta: translationMetaSchema,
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
export const priceMinorSchema = z
  .int()
  .min(0)
  .max(MAX_PRICE_MINOR.LBP)
  .meta({ description: "Minor units of the restaurant's base currency: USD cents or whole LBP" });

/** Each value once, kept in the enum's order so equal sets compare equal. */
export function tagSet<T extends string>(values: readonly [T, ...T[]]) {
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

/** One ingredient of a dish, in the dish's order. */
export const menuItemIngredientSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
  position: z.int(),
  /** Shown to diners on the dish page. */
  isKey: z.boolean(),
  /** A diner may ask for the dish without it, at no charge ("no onions"). */
  isRemovable: z.boolean(),
});
export type MenuItemIngredientView = z.infer<typeof menuItemIngredientSchema>;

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
  /** In the dish's order (P2-T06). */
  ingredients: z.array(menuItemIngredientSchema),
  /** The groups of options a diner chooses from, in the order shown (P2-T05). */
  modifierGroupIds: z.array(z.uuid()),
  /** Set while the owner's allergen confirmation stands (ALLERGEN_SAFETY §3). */
  allergensConfirmedAt: z.iso.datetime().nullable(),
  /** True until confirmed, and again after any change that invalidates the confirmation. */
  allergensNeedReview: z.boolean(),
  /** The last confirmation, kept after a change clears it; null if never confirmed. */
  allergensLastConfirmedAt: z.iso.datetime().nullable(),
  /** Languages AI wrote and nobody changed since (ADR-079). */
  translationMeta: translationMetaSchema,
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

export const INGREDIENT_NAME_MAX = 80;

const newIngredientSchema = z.strictObject({
  name: localizedTextSchema(INGREDIENT_NAME_MAX),
  isKey: z.boolean(),
  isRemovable: z.boolean(),
});

/**
 * The dish's whole list of ingredients, in order. One with an `id` keeps it (a diner's "no
 * onions" names it); one without is new; one left out is removed.
 */
const ingredientListSchema = z
  .array(newIngredientSchema.extend({ id: z.uuid().optional() }))
  .max(MAX_INGREDIENTS)
  .refine(
    (ingredients) => {
      const ids = ingredients.flatMap((ingredient) => (ingredient.id ? [ingredient.id] : []));
      return new Set(ids).size === ids.length;
    },
    { error: 'Each ingredient only once' },
  );

/** The groups of options on a dish, in the order a diner sees them. */
const modifierGroupIdsSchema = z
  .array(z.uuid())
  .max(MAX_ITEM_MODIFIER_GROUPS)
  .refine((ids) => new Set(ids).size === ids.length, { error: 'Each group only once' });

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
  ingredients: z.array(newIngredientSchema).max(MAX_INGREDIENTS).optional(),
  modifierGroupIds: modifierGroupIdsSchema.optional(),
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
 * be (turning a dish with sizes into a free one, for instance). `ingredients` and
 * `modifierGroupIds` replace those lists as their own routes do, so the dish drawer saves in one
 * request.
 */
export const updateMenuItemSchema = z
  .strictObject({
    ...itemFields,
    variants: variantListSchema,
    ingredients: ingredientListSchema,
    modifierGroupIds: modifierGroupIdsSchema,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { error: 'Change at least one field' });
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

export const replaceMenuItemVariantsSchema = z.strictObject({ variants: variantListSchema });
export type ReplaceMenuItemVariantsInput = z.infer<typeof replaceMenuItemVariantsSchema>;

export const replaceMenuItemIngredientsSchema = z.strictObject({
  ingredients: ingredientListSchema,
});
export type ReplaceMenuItemIngredientsInput = z.infer<typeof replaceMenuItemIngredientsSchema>;

/** Every group must be a live group of the restaurant. */
export const replaceMenuItemModifierGroupsSchema = z.strictObject({
  groupIds: modifierGroupIdsSchema,
});
export type ReplaceMenuItemModifierGroupsInput = z.infer<
  typeof replaceMenuItemModifierGroupsSchema
>;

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

/** The "86" switch for one option, e.g. an extra that ran out (P2-T09; staff may use it too). */
export const modifierOptionAvailabilitySchema = z.strictObject({ isAvailable: z.boolean() });
export type ModifierOptionAvailabilityInput = z.infer<typeof modifierOptionAvailabilitySchema>;

// ── Groups of options ───────────────────────────────────────────────────────────────────────

export const MODIFIER_GROUP_NAME_MAX = 60;
export const MODIFIER_OPTION_NAME_MAX = 60;

/** One choice in a group ("Halloumi"), with what it adds to the price and to the allergens. */
export const modifierOptionSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
  /** Added to the dish's price when chosen; never below 0. */
  priceDeltaMinor: z.int(),
  position: z.int(),
  /** Preselected for a diner. */
  isDefault: z.boolean(),
  /** False while the kitchen has run out of it. */
  isAvailable: z.boolean(),
  /** Allergens the option adds to the dish (halloumi adds milk). */
  addsAllergens: z.array(z.enum(ALLERGEN_CODES)),
  /**
   * When the owner confirmed `addsAllergens`, an empty list included (ALLERGEN_SAFETY §3.7);
   * null until then and again after the list changes. Diners see "Allergen impact of this option
   * not confirmed" while it is null.
   */
  addsAllergensConfirmedAt: z.iso.datetime().nullable(),
});
export type ModifierOptionView = z.infer<typeof modifierOptionSchema>;

/** A group of options shared by any dishes of the restaurant ("Choose a side"). */
export const modifierGroupSchema = z.object({
  id: z.uuid(),
  restaurantId: z.uuid(),
  name: localizedTextViewSchema,
  /** The fewest options a diner must choose; 0 makes the group optional. */
  minSelect: z.int(),
  /** The most options a diner may choose. */
  maxSelect: z.int(),
  position: z.int(),
  /** Live options in the order shown. */
  options: z.array(modifierOptionSchema),
  /** Live dishes the group is on. */
  itemCount: z.int(),
  /** Languages AI wrote and nobody changed since (ADR-079). */
  translationMeta: translationMetaSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ModifierGroupView = z.infer<typeof modifierGroupSchema>;

export const modifierGroupListSchema = z.object({ items: z.array(modifierGroupSchema) });
export type ModifierGroupList = z.infer<typeof modifierGroupListSchema>;

/** Never below 0 (ADR-038); the currency's own limit is `modifierGroupIssues`. */
const priceDeltaMinorSchema = z
  .int()
  .min(0)
  .max(MAX_PRICE_MINOR.LBP)
  .meta({ description: "Minor units of the restaurant's base currency, added when chosen" });

const newOptionSchema = z.strictObject({
  name: localizedTextSchema(MODIFIER_OPTION_NAME_MAX),
  priceDeltaMinor: priceDeltaMinorSchema,
  isDefault: z.boolean(),
  isAvailable: z.boolean(),
  /** Changing the list clears the option's confirmation and the dishes' it is on. */
  addsAllergens: tagSet(ALLERGEN_CODES),
});

/**
 * The group's whole list of options, in order. One with an `id` keeps it (orders name it); one
 * without is new; one left out is deleted. Every field is required, so an option's allergens are
 * never cleared by leaving them out.
 */
const optionListSchema = z
  .array(newOptionSchema.extend({ id: z.uuid().optional() }))
  .max(MAX_MODIFIER_OPTIONS)
  .refine(
    (options) => {
      const ids = options.flatMap((option) => (option.id ? [option.id] : []));
      return new Set(ids).size === ids.length;
    },
    { error: 'Each option only once' },
  );

const groupFields = {
  name: localizedTextSchema(MODIFIER_GROUP_NAME_MAX),
  minSelect: z.int().min(0).max(MAX_MODIFIER_OPTIONS),
  maxSelect: z.int().min(1).max(MAX_MODIFIER_OPTIONS),
};

/**
 * A new group at the end of the restaurant's list, with its options (at least one). Optional and
 * single-choice (0 to 1) unless told otherwise.
 */
export const createModifierGroupSchema = z.strictObject({
  name: groupFields.name,
  minSelect: groupFields.minSelect.optional(),
  maxSelect: groupFields.maxSelect.optional(),
  options: z.array(newOptionSchema).max(MAX_MODIFIER_OPTIONS),
});
export type CreateModifierGroupInput = z.infer<typeof createModifierGroupSchema>;

/** A whole group as an editor holds it: every field, each kept option with its ID. */
export const modifierGroupInputSchema = z.strictObject({
  ...groupFields,
  options: optionListSchema,
});
export type ModifierGroupInputBody = z.infer<typeof modifierGroupInputSchema>;

/**
 * Any of the fields; `options` replaces the list, so the rules that tie options to the group
 * (defaults and the minimum) are checked on the group as it will be.
 */
export const updateModifierGroupSchema = modifierGroupInputSchema
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { error: 'Change at least one field' });
export type UpdateModifierGroupInput = z.infer<typeof updateModifierGroupSchema>;

/**
 * Confirms an option's allergen impact as the owner saw it: `addsAllergens` must be the option's
 * list as it stands, so a stale screen cannot vouch for a list it did not show.
 */
export const confirmModifierOptionAllergensSchema = z.strictObject({
  addsAllergens: tagSet(ALLERGEN_CODES),
});
export type ConfirmModifierOptionAllergensInput = z.infer<
  typeof confirmModifierOptionAllergensSchema
>;

// ── The draft menu ──────────────────────────────────────────────────────────────────────────

/**
 * Everything the menu editor shows (`GET /restaurants/{rid}/menu`), in menu order. A dish's
 * allergen statuses are not here: they are read through `…/items/{id}/allergens` and the matrix
 * (P2-T07), which need `allergens.edit`.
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
  /** Every live group of options, in the restaurant's order. */
  modifierGroups: z.array(modifierGroupSchema),
});
export type MenuDraft = z.infer<typeof menuDraftSchema>;
