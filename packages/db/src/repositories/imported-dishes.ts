import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { ALLERGEN_CODES, type ImportPlan } from '@radd/shared';

import {
  menuCategories,
  menuItemAllergens,
  menuItemIngredients,
  menuItemModifierGroups,
  menuItems,
  menuItemVariants,
  modifierGroups,
  modifierOptions,
} from '../schema/menu.js';
import { BaseTenantRepository } from '../tenant.js';

/** Rows of one INSERT: PostgreSQL takes 65,535 values, and no table here has 60 columns. */
const ROWS_AT_ONCE = 1_000;

export interface ImportedDishCounts {
  dishes: number;
  hidden: number;
  unconfirmed: number;
}

/**
 * The dishes an import adds to the menu (P6-T03.c, ADR-078). A whole paper menu is written with a few
 * statements a table, whatever its length. Every query also names the organisation; RLS is the backstop.
 */
export class ImportedDishesRepository extends BaseTenantRepository {
  private async insertAll<T>(rows: readonly T[], insert: (some: T[]) => PromiseLike<unknown>) {
    for (let at = 0; at < rows.length; at += ROWS_AT_ONCE) {
      await insert(rows.slice(at, at + ROWS_AT_ONCE));
    }
  }

  /**
   * Writes the plan. Categories and groups go to the end of the restaurant's, dishes
   * to the end of their category, all hidden. Each dish gets its 14 allergens `unknown`, neither chosen
   * nor confirmed, whatever is suggested beside them (ALLERGEN_SAFETY §3.1, §3.2). Lock the import and
   * then the restaurant first.
   */
  async add(restaurantId: string, importId: string, plan: ImportPlan): Promise<void> {
    const scope = { organizationId: this.organizationId, restaurantId };
    const { rows: ends } = await this.tx.execute<{ category: number; option_group: number }>(sql`
      select (select coalesce(max(c.position) + 1, 0)::int from menu_categories c
               where c.organization_id = ${this.organizationId}
                 and c.restaurant_id = ${restaurantId} and c.deleted_at is null) as category,
             (select coalesce(max(g.position) + 1, 0)::int from modifier_groups g
               where g.organization_id = ${this.organizationId}
                 and g.restaurant_id = ${restaurantId} and g.deleted_at is null) as option_group`);
    const places = new Map(
      (
        await this.tx
          .select({
            categoryId: menuItems.categoryId,
            next: sql<number>`(max(${menuItems.position}) + 1)::int`,
          })
          .from(menuItems)
          .where(
            and(
              eq(menuItems.organizationId, this.organizationId),
              eq(menuItems.restaurantId, restaurantId),
              isNull(menuItems.deletedAt),
            ),
          )
          .groupBy(menuItems.categoryId)
      ).map(({ categoryId, next }) => [categoryId, next]),
    );
    const placeIn = (categoryId: string) => {
      const place = places.get(categoryId) ?? 0;
      places.set(categoryId, place + 1);
      return place;
    };

    await this.insertAll(
      plan.categories.map((category, index) => ({
        ...scope,
        ...category,
        position: (ends[0]?.category ?? 0) + index,
      })),
      (rows) => this.tx.insert(menuCategories).values(rows),
    );
    await this.insertAll(
      plan.optionGroups.map(({ options: _options, ...group }, index) => ({
        ...scope,
        ...group,
        minSelect: 0,
        position: (ends[0]?.option_group ?? 0) + index,
      })),
      (rows) => this.tx.insert(modifierGroups).values(rows),
    );
    // What an option adds to a dish's allergens is not known either: none, and not confirmed.
    await this.insertAll(
      plan.optionGroups.flatMap(({ id: groupId, options }) =>
        options.map((option, position) => ({ ...scope, groupId, ...option, position })),
      ),
      (rows) => this.tx.insert(modifierOptions).values(rows),
    );
    await this.insertAll(
      plan.dishes.map((dish) => ({
        ...scope,
        id: dish.id,
        categoryId: dish.categoryId,
        name: dish.name,
        description: dish.description,
        position: placeIn(dish.categoryId),
        basePriceMinor: dish.basePriceMinor,
        isVisible: false,
        spiceLevel: dish.spiceLevel,
        dietTags: dish.dietTags,
        itemTags: dish.itemTags,
        translationMeta: dish.translationMeta,
        sourceImportJobId: importId,
      })),
      (rows) => this.tx.insert(menuItems).values(rows),
    );
    await this.insertAll(
      plan.dishes.flatMap(({ id: itemId, variants }) =>
        variants.map((variant, position) => ({ ...scope, itemId, ...variant, position })),
      ),
      (rows) => this.tx.insert(menuItemVariants).values(rows),
    );
    await this.insertAll(
      plan.dishes.flatMap(({ id: itemId, ingredients }) =>
        ingredients.map((name, position) => ({ ...scope, itemId, name, position })),
      ),
      (rows) => this.tx.insert(menuItemIngredients).values(rows),
    );
    await this.insertAll(
      plan.dishes.flatMap(({ id: itemId, optionGroupId: groupId }) =>
        groupId === null ? [] : [{ ...scope, itemId, groupId, position: 0 }],
      ),
      (rows) => this.tx.insert(menuItemModifierGroups).values(rows),
    );
    await this.insertAll(
      plan.dishes.flatMap(({ id: itemId, suggestions }) =>
        ALLERGEN_CODES.map((allergen) => {
          const hint = suggestions.find((one) => one.allergen === allergen);
          return {
            ...scope,
            itemId,
            allergen,
            suggestedStatus: hint?.status ?? null,
            suggestionSource: hint?.source ?? null,
            suggestionReason: hint?.reason ?? null,
          };
        }),
      ),
      (rows) => this.tx.insert(menuItemAllergens).values(rows),
    );
  }

  private imported(restaurantId: string, importId: string) {
    return and(
      eq(menuItems.organizationId, this.organizationId),
      eq(menuItems.restaurantId, restaurantId),
      eq(menuItems.sourceImportJobId, importId),
      isNull(menuItems.deletedAt),
    );
  }

  /** The import's dishes as the menu has them now. */
  async counts(restaurantId: string, importId: string): Promise<ImportedDishCounts> {
    const [row] = await this.tx
      .select({
        dishes: sql<number>`count(*)::int`,
        hidden: sql<number>`(count(*) filter (where not ${menuItems.isVisible}))::int`,
        unconfirmed: sql<number>`(count(*) filter (where ${menuItems.allergensConfirmedAt} is null))::int`,
      })
      .from(menuItems)
      .where(this.imported(restaurantId, importId));
    return row ?? { dishes: 0, hidden: 0, unconfirmed: 0 };
  }

  async hiddenIds(restaurantId: string, importId: string): Promise<string[]> {
    const rows = await this.tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(this.imported(restaurantId, importId), eq(menuItems.isVisible, false)))
      .orderBy(asc(menuItems.id));
    return rows.map(({ id }) => id);
  }
}
