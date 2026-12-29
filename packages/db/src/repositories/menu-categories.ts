import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { type AvailabilitySchedule, type LocalizedText, type TranslationMeta } from '@radd/shared';

import { menuCategories } from '../schema/menu.js';
import { restaurants } from '../schema/restaurants.js';
import { BaseTenantRepository } from '../tenant.js';

export interface MenuCategoryRow {
  id: string;
  restaurantId: string;
  name: LocalizedText;
  position: number;
  isVisible: boolean;
  availabilitySchedule: AvailabilitySchedule | null;
  kitchenStationId: string | null;
  /** Live dishes in the category. */
  itemCount: number;
  translationMeta: TranslationMeta;
  createdAt: Date;
  updatedAt: Date;
}

export interface MenuCategoryChanges {
  name?: LocalizedText;
  isVisible?: boolean;
  availabilitySchedule?: AvailabilitySchedule | null;
  kitchenStationId?: string | null;
}

// Columns render without their table inside `sql`, so the correlated subquery names it by hand.
const itemCount = sql<number>`(
  select count(*)::int from menu_items i
   where i.category_id = "menu_categories"."id" and i.deleted_at is null
)`;

const columns = {
  id: menuCategories.id,
  restaurantId: menuCategories.restaurantId,
  name: menuCategories.name,
  position: menuCategories.position,
  isVisible: menuCategories.isVisible,
  availabilitySchedule: menuCategories.availabilitySchedule,
  kitchenStationId: menuCategories.kitchenStationId,
  itemCount,
  translationMeta: menuCategories.translationMeta,
  createdAt: menuCategories.createdAt,
  updatedAt: menuCategories.updatedAt,
};

/**
 * Menu categories of the current tenant (P2-T03, DATA_MODEL §6). Deleted categories stay for the
 * audit trail and are left out of every read. Every query also names the organisation; RLS is
 * the backstop.
 */
export class MenuCategoriesRepository extends BaseTenantRepository {
  private live(restaurantId: string) {
    return and(
      eq(menuCategories.organizationId, this.organizationId),
      eq(menuCategories.restaurantId, restaurantId),
      isNull(menuCategories.deletedAt),
    );
  }

  /**
   * Locks the restaurant until the transaction ends. Every write that numbers positions takes
   * it first, so two concurrent ones never give two categories the same place.
   */
  async lockRestaurant(restaurantId: string): Promise<boolean> {
    const rows = await this.tx
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(
        and(
          eq(restaurants.organizationId, this.organizationId),
          eq(restaurants.id, restaurantId),
          isNull(restaurants.deletedAt),
        ),
      )
      .for('update');
    return rows.length > 0;
  }

  /** In menu order; ties (none after a reorder) fall back to creation order. */
  async list(restaurantId: string): Promise<MenuCategoryRow[]> {
    return this.tx
      .select(columns)
      .from(menuCategories)
      .where(this.live(restaurantId))
      .orderBy(asc(menuCategories.position), asc(menuCategories.id));
  }

  async find(restaurantId: string, categoryId: string): Promise<MenuCategoryRow | undefined> {
    const [row] = await this.tx
      .select(columns)
      .from(menuCategories)
      .where(and(this.live(restaurantId), eq(menuCategories.id, categoryId)))
      .limit(1);
    return row;
  }

  /** At the end of the menu. Call `lockRestaurant` first. */
  async create(
    restaurantId: string,
    input: Required<MenuCategoryChanges> & { name: LocalizedText },
  ): Promise<MenuCategoryRow> {
    const [last] = await this.tx
      .select({ position: sql<number | null>`max(${menuCategories.position})` })
      .from(menuCategories)
      .where(this.live(restaurantId));
    const [created] = await this.tx
      .insert(menuCategories)
      .values({
        organizationId: this.organizationId,
        restaurantId,
        name: input.name,
        isVisible: input.isVisible,
        availabilitySchedule: input.availabilitySchedule,
        kitchenStationId: input.kitchenStationId,
        position: (last?.position ?? -1) + 1,
      })
      .returning({ id: menuCategories.id });
    if (!created) throw new Error('category insert returned no row');
    const row = await this.find(restaurantId, created.id);
    if (!row) throw new Error('created category not found');
    return row;
  }

  async update(
    restaurantId: string,
    categoryId: string,
    changes: MenuCategoryChanges,
  ): Promise<MenuCategoryRow | undefined> {
    const updated = await this.tx
      .update(menuCategories)
      .set(changes)
      .where(and(this.live(restaurantId), eq(menuCategories.id, categoryId)))
      .returning({ id: menuCategories.id });
    return updated.length > 0 ? this.find(restaurantId, categoryId) : undefined;
  }

  /**
   * Who wrote the languages of these fields, after an owner saved them (`marksAfterEdit`). Fields not
   * named keep their marks, and one with none is left alone.
   */
  async mark(restaurantId: string, categoryId: string, marks: TranslationMeta): Promise<void> {
    await this.tx
      .update(menuCategories)
      .set({
        translationMeta: sql`${menuCategories.translationMeta} || ${JSON.stringify(marks)}::jsonb`,
      })
      .where(
        and(
          this.live(restaurantId),
          eq(menuCategories.id, categoryId),
          sql`${menuCategories.translationMeta} <> '{}'::jsonb`,
        ),
      );
  }

  /**
   * Numbers the given categories 0, 1, 2… in that order, touching only those that move. The
   * caller checks that `ids` is exactly the live categories. Returns how many moved.
   */
  async reorder(restaurantId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const list = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const moved = await this.tx.execute(sql`
      update menu_categories c
         set position = o.ord - 1
        from unnest(array[${list}]) with ordinality as o(id, ord)
       where c.id = o.id
         and c.organization_id = ${this.organizationId}
         and c.restaurant_id = ${restaurantId}
         and c.deleted_at is null
         and c.position <> o.ord - 1
    `);
    return moved.rowCount ?? 0;
  }

  /**
   * Moves the category's live dishes to the end of another, keeping their order, and counts each
   * as a diner-visible change (`content_version`). Returns the moved dish IDs.
   */
  async moveItems(restaurantId: string, fromId: string, toId: string): Promise<string[]> {
    const moved = await this.tx.execute<{ id: string }>(sql`
      with base as (
        select coalesce(max(position) + 1, 0) as start
          from menu_items
         where organization_id = ${this.organizationId}
           and restaurant_id = ${restaurantId}
           and category_id = ${toId}
           and deleted_at is null
      ), moving as (
        select id, row_number() over (order by position, id) - 1 as offset_
          from menu_items
         where organization_id = ${this.organizationId}
           and restaurant_id = ${restaurantId}
           and category_id = ${fromId}
           and deleted_at is null
      )
      update menu_items i
         set category_id = ${toId},
             position = base.start + moving.offset_,
             content_version = i.content_version + 1
        from moving, base
       where i.id = moving.id
      returning i.id
    `);
    return moved.rows.map((row) => row.id);
  }

  async softDelete(restaurantId: string, categoryId: string): Promise<boolean> {
    const deleted = await this.tx
      .update(menuCategories)
      .set({ deletedAt: sql`now()` })
      .where(and(this.live(restaurantId), eq(menuCategories.id, categoryId)))
      .returning({ id: menuCategories.id });
    return deleted.length > 0;
  }
}
