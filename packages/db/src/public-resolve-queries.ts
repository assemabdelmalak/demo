import { eq, sql } from 'drizzle-orm';

import { isQrToken, type LocalizedText, type MenuPointer, menuPointerSchema } from '@radd/shared';

import { type Db } from './client.js';
import { menuVersions } from './schema/menu.js';
import { dinerDevices } from './schema/sessions.js';
import { withPublic } from './tenant.js';

/**
 * Reads for the diner's first request (P3-T01.a, ADR-049): a table's printed code, a restaurant's
 * own link, the published version a page loads, and the anonymous device row. Every read runs in
 * `withPublic`, where Row Level Security and the narrow lookup functions show live restaurants
 * only; nothing here reads a tenant table directly.
 */

export type PublicTableLookup =
  | {
      state: 'live';
      restaurantId: string;
      tableId: string;
      label: string;
      areaName: LocalizedText | null;
    }
  | { state: 'inactive' }
  | { state: 'unavailable' };

/**
 * The table behind a printed code, through `public_table_by_qr_token`. Undefined for a code that
 * is malformed, unknown, regenerated since, or whose table or restaurant was deleted.
 */
export async function findPublicTable(
  db: Db,
  qrToken: string,
): Promise<PublicTableLookup | undefined> {
  if (!isQrToken(qrToken)) return undefined;
  return withPublic(db, async (tx) => {
    const { rows } = await tx.execute<{
      state: 'live' | 'inactive' | 'unavailable';
      restaurant_id: string | null;
      table_id: string | null;
      label: string | null;
      area_name: LocalizedText | null;
    }>(sql`select * from public_table_by_qr_token(${qrToken})`);
    const row = rows[0];
    if (!row) return undefined;
    if (row.state !== 'live') return { state: row.state };
    if (!row.restaurant_id || !row.table_id || row.label === null) return undefined;
    return {
      state: 'live',
      restaurantId: row.restaurant_id,
      tableId: row.table_id,
      label: row.label,
      areaName: row.area_name,
    };
  });
}

/** A menu link's slug as stored (ADR-037); anything else cannot name a restaurant. */
const SLUG_PATTERN = /^[a-z0-9-]{3,48}$/;

/**
 * The live restaurant a menu link names, read from the public view, or undefined. The slug is
 * matched case-insensitively, as the column is `citext`.
 */
export async function findPublicRestaurantIdBySlug(
  db: Db,
  slug: string,
): Promise<string | undefined> {
  const wanted = slug.toLowerCase();
  if (!SLUG_PATTERN.test(wanted)) return undefined;
  return withPublic(db, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`select id from public_restaurants
           where slug = ${wanted} and published_menu_version_id is not null`,
    );
    return rows[0]?.id;
  });
}

/**
 * The current published version of a live restaurant and the snapshot's public profile and
 * opening hours (what `menuCache.pointerKey` caches), or undefined when it is not live. Only the
 * restaurant part of the snapshot is read.
 */
export async function loadPublicMenuPointer(
  db: Db,
  restaurantId: string,
): Promise<MenuPointer | undefined> {
  return withPublic(db, async (tx) => {
    // Row Level Security shows only the version the live restaurant points at.
    const [row] = await tx
      .select({
        version: menuVersions.version,
        restaurant: sql<unknown>`${menuVersions.snapshot} -> 'restaurant'`,
      })
      .from(menuVersions)
      .where(eq(menuVersions.restaurantId, restaurantId))
      .limit(1);
    if (!row) return undefined;
    const restaurant = row.restaurant as { openingHours?: unknown } | null;
    return menuPointerSchema.parse({
      version: row.version,
      restaurant,
      openingHours: restaurant?.openingHours,
    });
  });
}

/**
 * Records that a diner device was seen (ADR-049): created on its first visit, `last_seen_at`
 * moved on later ones, but at most once an hour (ADR-059), so a phone that loads a menu and joins
 * a table writes the row once, not on every request. The table is global and holds no personal
 * data (DATA_MODEL §7).
 */
export async function touchDinerDevice(db: Db, deviceId: string): Promise<void> {
  await db
    .insert(dinerDevices)
    .values({ id: deviceId })
    .onConflictDoUpdate({
      target: dinerDevices.id,
      set: { lastSeenAt: sql`now()` },
      setWhere: sql`${dinerDevices.lastSeenAt} < now() - interval '1 hour'`,
    });
}
