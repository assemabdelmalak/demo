import { and, asc, eq, sql } from 'drizzle-orm';

import { type LocalizedText } from '@radd/shared';

import { kitchenStations, menuCategories, menuItems } from '../schema/menu.js';
import { BaseTenantRepository } from '../tenant.js';

export interface KitchenStationRow {
  id: string;
  restaurantId: string;
  name: LocalizedText;
  position: number;
  /** Live categories that send their dishes here. */
  categoryCount: number;
  /** Live dishes routed here directly. */
  itemCount: number;
}

// Columns render without their table inside `sql`, so the correlated subqueries name it by hand.
const categoryCount = sql<number>`(
  select count(*)::int from menu_categories c
   where c.kitchen_station_id = "kitchen_stations"."id" and c.deleted_at is null
)`;
const itemCount = sql<number>`(
  select count(*)::int from menu_items i
   where i.kitchen_station_id = "kitchen_stations"."id" and i.deleted_at is null
)`;

const columns = {
  id: kitchenStations.id,
  restaurantId: kitchenStations.restaurantId,
  name: kitchenStations.name,
  position: kitchenStations.position,
  categoryCount,
  itemCount,
};

/**
 * Kitchen stations of the current tenant (P2-T03): where a category's or dish's tickets go once
 * the kitchen display exists (Phase 4). The table has no soft delete; deleting a station first
 * takes it off every category and dish. Every query also names the organisation; RLS is the
 * backstop.
 */
export class KitchenStationsRepository extends BaseTenantRepository {
  private of(restaurantId: string) {
    return and(
      eq(kitchenStations.organizationId, this.organizationId),
      eq(kitchenStations.restaurantId, restaurantId),
    );
  }

  async list(restaurantId: string): Promise<KitchenStationRow[]> {
    return this.tx
      .select(columns)
      .from(kitchenStations)
      .where(this.of(restaurantId))
      .orderBy(asc(kitchenStations.position), asc(kitchenStations.id));
  }

  async find(restaurantId: string, stationId: string): Promise<KitchenStationRow | undefined> {
    const [row] = await this.tx
      .select(columns)
      .from(kitchenStations)
      .where(and(this.of(restaurantId), eq(kitchenStations.id, stationId)))
      .limit(1);
    return row;
  }

  /** At the end of the list. Callers lock the restaurant first, as for categories. */
  async create(restaurantId: string, name: LocalizedText): Promise<KitchenStationRow> {
    const [last] = await this.tx
      .select({ position: sql<number | null>`max(${kitchenStations.position})` })
      .from(kitchenStations)
      .where(this.of(restaurantId));
    const [created] = await this.tx
      .insert(kitchenStations)
      .values({
        organizationId: this.organizationId,
        restaurantId,
        name,
        position: (last?.position ?? -1) + 1,
      })
      .returning({ id: kitchenStations.id });
    if (!created) throw new Error('station insert returned no row');
    const row = await this.find(restaurantId, created.id);
    if (!row) throw new Error('created station not found');
    return row;
  }

  async rename(
    restaurantId: string,
    stationId: string,
    name: LocalizedText,
  ): Promise<KitchenStationRow | undefined> {
    const updated = await this.tx
      .update(kitchenStations)
      .set({ name })
      .where(and(this.of(restaurantId), eq(kitchenStations.id, stationId)))
      .returning({ id: kitchenStations.id });
    return updated.length > 0 ? this.find(restaurantId, stationId) : undefined;
  }

  /**
   * Takes the station off every category and dish that uses it (deleted ones too, which the
   * foreign key would otherwise hold), then deletes it. False when it does not exist.
   */
  async delete(restaurantId: string, stationId: string): Promise<boolean> {
    await this.tx
      .update(menuCategories)
      .set({ kitchenStationId: null })
      .where(
        and(
          eq(menuCategories.organizationId, this.organizationId),
          eq(menuCategories.restaurantId, restaurantId),
          eq(menuCategories.kitchenStationId, stationId),
        ),
      );
    await this.tx
      .update(menuItems)
      .set({ kitchenStationId: null })
      .where(
        and(
          eq(menuItems.organizationId, this.organizationId),
          eq(menuItems.restaurantId, restaurantId),
          eq(menuItems.kitchenStationId, stationId),
        ),
      );
    const deleted = await this.tx
      .delete(kitchenStations)
      .where(and(this.of(restaurantId), eq(kitchenStations.id, stationId)))
      .returning({ id: kitchenStations.id });
    return deleted.length > 0;
  }

  /** Whether the station exists in this restaurant: a category or dish may only use its own. */
  async exists(restaurantId: string, stationId: string): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: kitchenStations.id })
      .from(kitchenStations)
      .where(and(this.of(restaurantId), eq(kitchenStations.id, stationId)))
      .limit(1);
    return row !== undefined;
  }
}
