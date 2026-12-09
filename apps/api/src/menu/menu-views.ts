import { type KitchenStationRow, type MenuCategoryRow, type MenuItemRow } from '@radd/db';
import {
  type ImageView,
  type KitchenStationView,
  kitchenStationSchema,
  type MenuCategoryView,
  menuCategorySchema,
  type MenuItemView,
  menuItemSchema,
} from '@radd/shared';

export function toMenuCategoryView(row: MenuCategoryRow): MenuCategoryView {
  return menuCategorySchema.parse({
    ...row,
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
    variants: row.variants.map(({ id, name, priceMinor, position, isDefault }) => ({
      id,
      name,
      priceMinor,
      position,
      isDefault,
    })),
    image: row.imageAssetId ? (images.get(row.imageAssetId) ?? null) : null,
    allergensConfirmedAt: row.allergensConfirmedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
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
