import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import {
  type AvailabilitySchedule,
  type DietTag,
  type ItemTag,
  type LocalizedText,
  type TranslationMeta,
} from '@radd/shared';

import {
  menuCategories,
  menuItemIngredients,
  menuItemModifierGroups,
  menuItems,
  menuItemVariants,
  modifierGroups,
} from '../schema/menu.js';
import { BaseTenantRepository } from '../tenant.js';

export interface MenuItemVariantRow {
  id: string;
  itemId: string;
  name: LocalizedText;
  priceMinor: number;
  position: number;
  isDefault: boolean;
}

export interface MenuItemIngredientRow {
  id: string;
  itemId: string;
  name: LocalizedText;
  position: number;
  isKey: boolean;
  isRemovable: boolean;
}

export interface MenuItemRow {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: LocalizedText;
  description: LocalizedText | null;
  position: number;
  basePriceMinor: number;
  imageAssetId: string | null;
  isAvailable: boolean;
  isVisible: boolean;
  availabilitySchedule: AvailabilitySchedule | null;
  spiceLevel: number | null;
  calories: number | null;
  prepMinutes: number | null;
  dietTags: DietTag[];
  itemTags: ItemTag[];
  kitchenStationId: string | null;
  allergensConfirmedAt: Date | null;
  allergensNeedReview: boolean;
  allergensLastConfirmedAt: Date | null;
  translationMeta: TranslationMeta;
  contentVersion: number;
  createdAt: Date;
  updatedAt: Date;
  /** Live sizes in menu order. */
  variants: MenuItemVariantRow[];
  /** In the dish's order. */
  ingredients: MenuItemIngredientRow[];
  /** Live groups of options on the dish, in the order shown. */
  modifierGroupIds: string[];
}

/** The fields an owner edits directly (sizes go through `replaceVariants`). */
export interface MenuItemChanges {
  categoryId?: string;
  name?: LocalizedText;
  description?: LocalizedText | null;
  basePriceMinor?: number;
  imageAssetId?: string | null;
  isAvailable?: boolean;
  isVisible?: boolean;
  availabilitySchedule?: AvailabilitySchedule | null;
  spiceLevel?: number | null;
  calories?: number | null;
  prepMinutes?: number | null;
  dietTags?: DietTag[];
  itemTags?: ItemTag[];
  kitchenStationId?: string | null;
}

export interface MenuItemIngredientInput {
  /** Keeps an existing ingredient (a diner's "no onions" names it); absent for a new one. */
  id?: string | undefined;
  name: LocalizedText;
  isKey: boolean;
  isRemovable: boolean;
}

export interface MenuItemVariantInput {
  /** Keeps an existing size (order lines point at it); absent for a new one. */
  id?: string | undefined;
  name: LocalizedText;
  priceMinor: number;
  isDefault: boolean;
}

const columns = {
  id: menuItems.id,
  restaurantId: menuItems.restaurantId,
  categoryId: menuItems.categoryId,
  name: menuItems.name,
  description: menuItems.description,
  position: menuItems.position,
  basePriceMinor: menuItems.basePriceMinor,
  imageAssetId: menuItems.imageAssetId,
  isAvailable: menuItems.isAvailable,
  isVisible: menuItems.isVisible,
  availabilitySchedule: menuItems.availabilitySchedule,
  spiceLevel: menuItems.spiceLevel,
  calories: menuItems.calories,
  prepMinutes: menuItems.prepMinutes,
  dietTags: menuItems.dietTags,
  itemTags: menuItems.itemTags,
  kitchenStationId: menuItems.kitchenStationId,
  allergensConfirmedAt: menuItems.allergensConfirmedAt,
  allergensNeedReview: menuItems.allergensNeedReview,
  allergensLastConfirmedAt: menuItems.allergensLastConfirmedAt,
  translationMeta: menuItems.translationMeta,
  contentVersion: menuItems.contentVersion,
  createdAt: menuItems.createdAt,
  updatedAt: menuItems.updatedAt,
};

/**
 * Dishes of the current tenant and their sizes (P2-T04, DATA_MODEL §6). Deleted dishes and sizes
 * stay for the audit trail and for orders that name them, and are left out of every read.
 * Writes that number positions run after `MenuCategoriesRepository.lockRestaurant`. Every query
 * also names the organisation; RLS is the backstop.
 */
export class MenuItemsRepository extends BaseTenantRepository {
  /** The names of every live dish of the restaurant, hidden ones too. */
  async names(restaurantId: string): Promise<{ id: string; name: LocalizedText }[]> {
    return this.tx
      .select({ id: menuItems.id, name: menuItems.name })
      .from(menuItems)
      .where(
        and(
          eq(menuItems.organizationId, this.organizationId),
          eq(menuItems.restaurantId, restaurantId),
          isNull(menuItems.deletedAt),
        ),
      )
      .orderBy(asc(menuItems.id));
  }

  private live(restaurantId: string) {
    return and(
      eq(menuItems.organizationId, this.organizationId),
      eq(menuItems.restaurantId, restaurantId),
      isNull(menuItems.deletedAt),
    );
  }

  /** Adds each dish's live sizes, its ingredients and its live groups of options. */
  private async withDetails(
    rows: Omit<MenuItemRow, 'variants' | 'ingredients' | 'modifierGroupIds'>[],
  ): Promise<MenuItemRow[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const variants = await this.tx
      .select({
        id: menuItemVariants.id,
        itemId: menuItemVariants.itemId,
        name: menuItemVariants.name,
        priceMinor: menuItemVariants.priceMinor,
        position: menuItemVariants.position,
        isDefault: menuItemVariants.isDefault,
      })
      .from(menuItemVariants)
      .where(
        and(
          eq(menuItemVariants.organizationId, this.organizationId),
          inArray(menuItemVariants.itemId, ids),
          isNull(menuItemVariants.deletedAt),
        ),
      )
      .orderBy(asc(menuItemVariants.position), asc(menuItemVariants.id));
    const ingredients = await this.tx
      .select({
        id: menuItemIngredients.id,
        itemId: menuItemIngredients.itemId,
        name: menuItemIngredients.name,
        position: menuItemIngredients.position,
        isKey: menuItemIngredients.isKey,
        isRemovable: menuItemIngredients.isRemovable,
      })
      .from(menuItemIngredients)
      .where(
        and(
          eq(menuItemIngredients.organizationId, this.organizationId),
          inArray(menuItemIngredients.itemId, ids),
        ),
      )
      .orderBy(asc(menuItemIngredients.position), asc(menuItemIngredients.id));
    const groups = await this.tx
      .select({ itemId: menuItemModifierGroups.itemId, groupId: menuItemModifierGroups.groupId })
      .from(menuItemModifierGroups)
      .innerJoin(
        modifierGroups,
        and(
          eq(modifierGroups.id, menuItemModifierGroups.groupId),
          isNull(modifierGroups.deletedAt),
        ),
      )
      .where(
        and(
          eq(menuItemModifierGroups.organizationId, this.organizationId),
          inArray(menuItemModifierGroups.itemId, ids),
        ),
      )
      .orderBy(asc(menuItemModifierGroups.position), asc(menuItemModifierGroups.groupId));
    return rows.map((row) => ({
      ...row,
      variants: variants.filter((variant) => variant.itemId === row.id),
      ingredients: ingredients.filter((ingredient) => ingredient.itemId === row.id),
      modifierGroupIds: groups.filter((group) => group.itemId === row.id).map((g) => g.groupId),
    }));
  }

  /** Every live dish of a live category, by category in menu order, then by position. */
  async list(restaurantId: string): Promise<MenuItemRow[]> {
    const rows = await this.tx
      .select(columns)
      .from(menuItems)
      .innerJoin(
        menuCategories,
        and(eq(menuCategories.id, menuItems.categoryId), isNull(menuCategories.deletedAt)),
      )
      .where(this.live(restaurantId))
      .orderBy(
        asc(menuCategories.position),
        asc(menuCategories.id),
        asc(menuItems.position),
        asc(menuItems.id),
      );
    return this.withDetails(rows);
  }

  async find(restaurantId: string, itemId: string): Promise<MenuItemRow | undefined> {
    const [row] = await this.findMany(restaurantId, [itemId]);
    return row;
  }

  /** The live dishes among `itemIds`, in menu order within each category. */
  async findMany(restaurantId: string, itemIds: readonly string[]): Promise<MenuItemRow[]> {
    if (itemIds.length === 0) return [];
    const rows = await this.tx
      .select(columns)
      .from(menuItems)
      .where(and(this.live(restaurantId), inArray(menuItems.id, [...itemIds])))
      .orderBy(asc(menuItems.categoryId), asc(menuItems.position), asc(menuItems.id));
    return this.withDetails(rows);
  }

  /** IDs of the category's live dishes in their order. */
  async idsInCategory(restaurantId: string, categoryId: string): Promise<string[]> {
    const rows = await this.tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(this.live(restaurantId), eq(menuItems.categoryId, categoryId)))
      .orderBy(asc(menuItems.position), asc(menuItems.id));
    return rows.map((row) => row.id);
  }

  /** The position after the category's last live dish. */
  private endOf(restaurantId: string, categoryId: string) {
    return sql<number>`(
      select coalesce(max(i.position) + 1, 0) from menu_items i
       where i.organization_id = ${this.organizationId}
         and i.restaurant_id = ${restaurantId}
         and i.category_id = ${categoryId}
         and i.deleted_at is null
    )`;
  }

  /** At the end of its category. Call `lockRestaurant` first. */
  async create(
    restaurantId: string,
    input: Required<MenuItemChanges> & { categoryId: string; name: LocalizedText },
  ): Promise<string> {
    const [created] = await this.tx
      .insert(menuItems)
      .values({
        organizationId: this.organizationId,
        restaurantId,
        ...input,
        position: this.endOf(restaurantId, input.categoryId),
      })
      .returning({ id: menuItems.id });
    if (!created) throw new Error('dish insert returned no row');
    return created.id;
  }

  /**
   * Applies `changes`; a new `categoryId` puts the dish at the end of that category. With
   * `bumpContent`, counts as a change diners see (`content_version`). Call `lockRestaurant`
   * first when the category changes.
   */
  async update(
    restaurantId: string,
    itemId: string,
    changes: MenuItemChanges,
    { bumpContent }: { bumpContent: boolean },
  ): Promise<boolean> {
    const updated = await this.tx
      .update(menuItems)
      .set({
        ...changes,
        ...(changes.categoryId ? { position: this.endOf(restaurantId, changes.categoryId) } : {}),
        ...(bumpContent ? { contentVersion: sql`${menuItems.contentVersion} + 1` } : {}),
      })
      .where(and(this.live(restaurantId), eq(menuItems.id, itemId)))
      .returning({ id: menuItems.id });
    return updated.length > 0;
  }

  /**
   * Who wrote the languages of these fields, after an owner saved them (`marksAfterEdit`). Fields not
   * named keep their marks, and one with none is left alone.
   */
  async mark(restaurantId: string, itemId: string, marks: TranslationMeta): Promise<void> {
    await this.tx
      .update(menuItems)
      .set({
        translationMeta: sql`${menuItems.translationMeta} || ${JSON.stringify(marks)}::jsonb`,
      })
      .where(
        and(
          this.live(restaurantId),
          eq(menuItems.id, itemId),
          sql`${menuItems.translationMeta} <> '{}'::jsonb`,
        ),
      );
  }

  async softDelete(restaurantId: string, itemId: string): Promise<boolean> {
    const deleted = await this.tx
      .update(menuItems)
      .set({ deletedAt: sql`now()` })
      .where(and(this.live(restaurantId), eq(menuItems.id, itemId)))
      .returning({ id: menuItems.id });
    return deleted.length > 0;
  }

  /**
   * Numbers the category's dishes 0, 1, 2… in the given order, touching only those that move.
   * The caller checks that `ids` is exactly the category's live dishes. Returns how many moved.
   */
  async reorder(restaurantId: string, categoryId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const list = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const moved = await this.tx.execute(sql`
      update menu_items i
         set position = o.ord - 1
        from unnest(array[${list}]) with ordinality as o(id, ord)
       where i.id = o.id
         and i.organization_id = ${this.organizationId}
         and i.restaurant_id = ${restaurantId}
         and i.category_id = ${categoryId}
         and i.deleted_at is null
         and i.position <> o.ord - 1
    `);
    return moved.rowCount ?? 0;
  }

  /**
   * Sets visibility or availability on the given live dishes, touching and counting as a change
   * diners see only those that differ. Returns the IDs that changed.
   */
  async setFlag(
    restaurantId: string,
    itemIds: readonly string[],
    flag: 'isVisible' | 'isAvailable',
    value: boolean,
  ): Promise<string[]> {
    if (itemIds.length === 0) return [];
    const column = flag === 'isVisible' ? menuItems.isVisible : menuItems.isAvailable;
    const changed = await this.tx
      .update(menuItems)
      .set({
        ...(flag === 'isVisible' ? { isVisible: value } : { isAvailable: value }),
        contentVersion: sql`${menuItems.contentVersion} + 1`,
      })
      .where(
        and(
          this.live(restaurantId),
          inArray(menuItems.id, [...itemIds]),
          sql`${column} is distinct from ${value}`,
        ),
      )
      .returning({ id: menuItems.id });
    return changed.map((row) => row.id);
  }

  /**
   * Moves the given live dishes that are not already there to the end of `categoryId`, in the
   * order given, each counting as a change diners see. Call `lockRestaurant` first. Returns the
   * IDs that moved.
   */
  async moveTo(
    restaurantId: string,
    itemIds: readonly string[],
    categoryId: string,
  ): Promise<string[]> {
    if (itemIds.length === 0) return [];
    const list = sql.join(
      itemIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const moved = await this.tx.execute<{ id: string }>(sql`
      with base as (
        select ${this.endOf(restaurantId, categoryId)} as start
      ), moving as (
        select i.id, row_number() over (order by o.ord) - 1 as offset_
          from menu_items i
          join unnest(array[${list}]) with ordinality as o(id, ord) on o.id = i.id
         where i.organization_id = ${this.organizationId}
           and i.restaurant_id = ${restaurantId}
           and i.category_id <> ${categoryId}
           and i.deleted_at is null
      )
      update menu_items i
         set category_id = ${categoryId},
             position = base.start + moving.offset_,
             content_version = i.content_version + 1
        from moving, base
       where i.id = moving.id
      returning i.id
    `);
    return moved.rows.map((row) => row.id);
  }

  /**
   * Replaces the dish's live sizes with `variants`, in that order: a size with a known `id` is
   * updated in place, one without is created, and a live size left out is soft-deleted (orders
   * that name it keep it). The caller checks that every `id` is one of the dish's live sizes.
   */
  async replaceVariants(
    restaurantId: string,
    itemId: string,
    variants: readonly MenuItemVariantInput[],
  ): Promise<void> {
    const kept = variants.flatMap((variant) => (variant.id ? [variant.id] : []));
    await this.tx
      .update(menuItemVariants)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          eq(menuItemVariants.organizationId, this.organizationId),
          eq(menuItemVariants.itemId, itemId),
          isNull(menuItemVariants.deletedAt),
          ...(kept.length > 0 ? [notInArray(menuItemVariants.id, kept)] : []),
        ),
      );
    for (const [position, variant] of variants.entries()) {
      const values = {
        name: variant.name,
        priceMinor: variant.priceMinor,
        isDefault: variant.isDefault,
        position,
      };
      if (variant.id) {
        await this.tx
          .update(menuItemVariants)
          .set(values)
          .where(
            and(
              eq(menuItemVariants.organizationId, this.organizationId),
              eq(menuItemVariants.itemId, itemId),
              eq(menuItemVariants.id, variant.id),
            ),
          );
      } else {
        await this.tx.insert(menuItemVariants).values({
          organizationId: this.organizationId,
          restaurantId,
          itemId,
          ...values,
        });
      }
    }
  }

  /** Counts a change to the dishes' sizes, ingredients or options as one diners see. */
  async bumpContent(restaurantId: string, itemIds: string | readonly string[]): Promise<void> {
    const ids = typeof itemIds === 'string' ? [itemIds] : [...itemIds];
    if (ids.length === 0) return;
    await this.tx
      .update(menuItems)
      .set({ contentVersion: sql`${menuItems.contentVersion} + 1` })
      .where(and(this.live(restaurantId), inArray(menuItems.id, ids)));
  }

  /**
   * Replaces the dish's ingredients with `ingredients`, in that order: one with a known `id` is
   * updated in place, one without is created, and one left out is removed. The caller checks
   * that every `id` is one of the dish's ingredients, and reconciles the allergen confirmation.
   */
  async replaceIngredients(
    restaurantId: string,
    itemId: string,
    ingredients: readonly MenuItemIngredientInput[],
  ): Promise<void> {
    const kept = ingredients.flatMap((ingredient) => (ingredient.id ? [ingredient.id] : []));
    await this.tx
      .delete(menuItemIngredients)
      .where(
        and(
          eq(menuItemIngredients.organizationId, this.organizationId),
          eq(menuItemIngredients.itemId, itemId),
          ...(kept.length > 0 ? [notInArray(menuItemIngredients.id, kept)] : []),
        ),
      );
    for (const [position, ingredient] of ingredients.entries()) {
      const values = {
        name: ingredient.name,
        isKey: ingredient.isKey,
        isRemovable: ingredient.isRemovable,
        position,
      };
      if (ingredient.id) {
        await this.tx
          .update(menuItemIngredients)
          .set(values)
          .where(
            and(
              eq(menuItemIngredients.organizationId, this.organizationId),
              eq(menuItemIngredients.itemId, itemId),
              eq(menuItemIngredients.id, ingredient.id),
            ),
          );
      } else {
        await this.tx.insert(menuItemIngredients).values({
          organizationId: this.organizationId,
          restaurantId,
          itemId,
          ...values,
        });
      }
    }
  }

  /**
   * Puts exactly `groupIds` on the dish, in that order. The caller checks that each is a live
   * group of the restaurant, and reconciles the allergen confirmation.
   */
  async replaceModifierGroups(
    restaurantId: string,
    itemId: string,
    groupIds: readonly string[],
  ): Promise<void> {
    await this.tx
      .delete(menuItemModifierGroups)
      .where(
        and(
          eq(menuItemModifierGroups.organizationId, this.organizationId),
          eq(menuItemModifierGroups.itemId, itemId),
        ),
      );
    if (groupIds.length === 0) return;
    await this.tx.insert(menuItemModifierGroups).values(
      groupIds.map((groupId, position) => ({
        organizationId: this.organizationId,
        restaurantId,
        itemId,
        groupId,
        position,
      })),
    );
  }
}
