import { eq, sql } from 'drizzle-orm';

import {
  type AvailabilitySource,
  buildAvailabilitySource,
  isUuid,
  menuSnapshotSchema,
} from '@radd/shared';

import { type Db } from './client.js';
import { menuVersions } from './schema/menu.js';
import { withPublic } from './tenant.js';

/**
 * A live restaurant's availability source (ADR-042), read in one public transaction: the
 * published version (its schedules and timezone), the LBP rate from the public view, and the
 * dishes and options switched off, through `public_unavailable_menu_ids`. Undefined when the
 * restaurant is not live or has nothing published.
 */
export async function loadPublicAvailabilitySource(
  db: Db,
  restaurantId: string,
): Promise<AvailabilitySource | undefined> {
  if (!isUuid(restaurantId)) return undefined;
  return withPublic(db, async (tx) => {
    const { rows: restaurants } = await tx.execute<{ lbp_rate: number }>(
      sql`select lbp_rate from public_restaurants where id = ${restaurantId}`,
    );
    const lbpRate = restaurants[0]?.lbp_rate;
    if (lbpRate === undefined) return undefined;
    // Row Level Security shows only the version the live restaurant points at.
    const [version] = await tx
      .select({ snapshot: menuVersions.snapshot })
      .from(menuVersions)
      .where(eq(menuVersions.restaurantId, restaurantId))
      .limit(1);
    if (!version) return undefined;
    const snapshot = menuSnapshotSchema.parse(version.snapshot);
    const { rows: unavailable } = await tx.execute<{ kind: 'item' | 'option'; id: string }>(
      sql`select kind, id from public_unavailable_menu_ids(${restaurantId})`,
    );
    return buildAvailabilitySource(snapshot, {
      lbpRate,
      unavailableItemIds: unavailable.filter((row) => row.kind === 'item').map((row) => row.id),
      unavailableOptionIds: unavailable.filter((row) => row.kind === 'option').map((row) => row.id),
    });
  });
}
