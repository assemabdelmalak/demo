import { eq, sql } from 'drizzle-orm';

import { isUuid, type MenuEventRecord, type MenuEventScope } from '@radd/shared';

import { type Db } from './client.js';
import { menuEvents } from './schema/analytics.js';
import { menuVersions } from './schema/menu.js';
import { withPublic, withTenant } from './tenant.js';

/**
 * Analytics events (ADR-056, P3-T07.a): what the ingest route checks events against, the worker's
 * insert and its partition upkeep.
 */

/**
 * The dishes and categories of a live restaurant's current menu, for checking analytics events,
 * or undefined when the restaurant is not live. Read in `withPublic`, where Row Level Security
 * shows only the version a live restaurant points at; only IDs leave the database.
 */
export async function loadPublicMenuEventScope(
  db: Db,
  restaurantId: string,
): Promise<MenuEventScope | undefined> {
  if (!isUuid(restaurantId)) return undefined;
  return withPublic(db, async (tx) => {
    const [row] = await tx
      .select({
        organizationId: menuVersions.organizationId,
        timezone: sql<string | null>`${menuVersions.snapshot} -> 'restaurant' ->> 'timezone'`,
        dishIds: sql<string[]>`coalesce(
          (select array_agg(k) from jsonb_object_keys(${menuVersions.snapshot} -> 'items') as k),
          '{}'::text[])`,
        categoryIds: sql<string[]>`coalesce(
          (select array_agg(c ->> 'id')
             from jsonb_array_elements(${menuVersions.snapshot} -> 'categories') as c),
          '{}'::text[])`,
      })
      .from(menuVersions)
      .where(eq(menuVersions.restaurantId, restaurantId))
      .limit(1);
    if (!row) return undefined;
    return {
      organizationId: row.organizationId,
      restaurantId,
      timezone: row.timezone ?? 'Asia/Beirut',
      dishIds: new Set(row.dishIds.map((id) => id.toLowerCase())),
      categoryIds: new Set(row.categoryIds.map((id) => id.toLowerCase())),
    };
  });
}

/**
 * Inserts one organisation's events in one statement, inside its tenant transaction (the worker
 * has `INSERT` on `menu_events` only through Row Level Security, like the API).
 */
export async function insertMenuEvents(
  db: Db,
  organizationId: string,
  records: readonly MenuEventRecord[],
): Promise<number> {
  if (records.length === 0) return 0;
  await withTenant(db, organizationId, (tx) =>
    tx.insert(menuEvents).values(
      records.map((record) => ({
        organizationId: record.organizationId,
        restaurantId: record.restaurantId,
        deviceId: record.deviceId,
        type: record.type,
        dishId: record.dishId,
        categoryId: record.categoryId,
        payload: record.payload,
        locale: record.locale,
        occurredAt: new Date(record.occurredAt),
      })),
    ),
  );
  return records.length;
}

/** Keeps this month's and the next two months' partitions of `menu_events` (worker only). */
export async function ensureMenuEventPartitions(db: Db): Promise<void> {
  await db.execute(sql`select worker_ensure_menu_events_partitions()`);
}
