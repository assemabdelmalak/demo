import { type KitchenStationRow, type MenuCategoryRow } from '@radd/db';
import {
  type KitchenStationView,
  kitchenStationSchema,
  type MenuCategoryView,
  menuCategorySchema,
} from '@radd/shared';

export function toMenuCategoryView(row: MenuCategoryRow): MenuCategoryView {
  return menuCategorySchema.parse({
    ...row,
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
