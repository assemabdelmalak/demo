import {
  type DishAllergensRow,
  type KitchenStationRow,
  type MenuCategoryRow,
  type MenuItemRow,
  type ModifierGroupRow,
} from '@radd/db';
import {
  allAllergensSet,
  allergenConfirmationStands,
  cleanMeta,
  type DishAllergensView,
  dishAllergensSchema,
  type ImageView,
  type KitchenStationView,
  kitchenStationSchema,
  type MenuCategoryView,
  menuCategorySchema,
  type MenuItemView,
  menuItemSchema,
  type ModifierGroupView,
  modifierGroupSchema,
} from '@radd/shared';

export function toMenuCategoryView(row: MenuCategoryRow): MenuCategoryView {
  return menuCategorySchema.parse({
    ...row,
    translationMeta: cleanMeta(row.translationMeta),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** A dish with its photo, which is null while the image cannot be shown. */
export function toMenuItemView(
  row: MenuItemRow,
  images: ReadonlyMap<string, ImageView>,
): MenuItemView {
  return menuItemSchema.parse({
    ...row,
    translationMeta: cleanMeta(row.translationMeta),
    variants: row.variants.map(({ id, name, priceMinor, position, isDefault }) => ({
      id,
      name,
      priceMinor,
      position,
      isDefault,
    })),
    image: row.imageAssetId ? (images.get(row.imageAssetId) ?? null) : null,
    allergensConfirmedAt: row.allergensConfirmedAt?.toISOString() ?? null,
    allergensLastConfirmedAt: row.allergensLastConfirmedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** A group of options with its options, each with when its allergen impact was confirmed. */
export function toModifierGroupView(row: ModifierGroupRow): ModifierGroupView {
  return modifierGroupSchema.parse({
    ...row,
    translationMeta: cleanMeta(row.translationMeta),
    options: row.options.map((option) => ({
      ...option,
      addsAllergensConfirmedAt: option.addsAllergensConfirmedAt?.toISOString() ?? null,
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/**
 * A dish's 14 allergen rows as the owner works on them, with whether the confirmation stands
 * (ADR-039) and the fingerprint a confirmation must send back.
 */
export function toDishAllergensView(row: DishAllergensRow): DishAllergensView {
  return dishAllergensSchema.parse({
    itemId: row.id,
    categoryId: row.categoryId,
    name: row.name,
    allergens: row.allergens.map((allergen) => ({
      allergen: allergen.allergen,
      status: allergen.status,
      statusSetAt: allergen.statusSetAt?.toISOString() ?? null,
      notes: allergen.notes,
      confirmedAt: allergen.confirmedAt?.toISOString() ?? null,
      suggestion: allergen.suggestedStatus
        ? {
            status: allergen.suggestedStatus,
            source: allergen.suggestionSource,
            reason: allergen.suggestionReason,
            confidence: allergen.suggestionConfidence,
          }
        : null,
    })),
    allSet: allAllergensSet(row.allergens),
    confirmed: allergenConfirmationStands({
      confirmedAt: row.allergensConfirmedAt,
      needsReview: row.allergensNeedReview,
      storedHash: row.storedBasisHash,
      currentHash: row.currentBasisHash,
      rows: row.allergens,
    }),
    allergensConfirmedAt: row.allergensConfirmedAt?.toISOString() ?? null,
    allergensNeedReview: row.allergensNeedReview,
    allergensLastConfirmedAt: row.allergensLastConfirmedAt?.toISOString() ?? null,
    contentVersion: row.contentVersion,
    basisHash: row.currentBasisHash,
  });
}

export function toKitchenStationView(row: KitchenStationRow): KitchenStationView {
  return kitchenStationSchema.parse(row);
}

/** JSON with sorted keys, so `{ en, ar }` and `{ ar, en }` compare equal. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}
