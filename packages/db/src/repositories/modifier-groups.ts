import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import { type AllergenCode, type LocalizedText, type TranslationMeta } from '@radd/shared';

import {
  menuItemModifierGroups,
  menuItems,
  modifierGroups,
  modifierOptions,
} from '../schema/menu.js';
import { BaseTenantRepository } from '../tenant.js';

export interface ModifierOptionRow {
  id: string;
  groupId: string;
  name: LocalizedText;
  priceDeltaMinor: number;
  position: number;
  isDefault: boolean;
  isAvailable: boolean;
  addsAllergens: AllergenCode[];
  addsAllergensConfirmedAt: Date | null;
}

export interface ModifierGroupRow {
  id: string;
  restaurantId: string;
  name: LocalizedText;
  minSelect: number;
  maxSelect: number;
  position: number;
  /** Live dishes the group is on. */
  itemCount: number;
  translationMeta: TranslationMeta;
  createdAt: Date;
  updatedAt: Date;
  /** Live options in their order. */
  options: ModifierOptionRow[];
}

export interface ModifierGroupChanges {
  name?: LocalizedText;
  minSelect?: number;
  maxSelect?: number;
}

export interface ModifierOptionInput {
  /** Keeps an existing option (order lines name it); absent for a new one. */
  id?: string | undefined;
  name: LocalizedText;
  priceDeltaMinor: number;
  isDefault: boolean;
  isAvailable: boolean;
  addsAllergens: readonly AllergenCode[];
}

// Columns render without their table inside `sql`, so the correlated subquery names it by hand.
const itemCount = sql<number>`(
  select count(*)::int from menu_item_modifier_groups a
    join menu_items i on i.id = a.item_id and i.deleted_at is null
   where a.group_id = "modifier_groups"."id"
)`;

const columns = {
  id: modifierGroups.id,
  restaurantId: modifierGroups.restaurantId,
  name: modifierGroups.name,
  minSelect: modifierGroups.minSelect,
  maxSelect: modifierGroups.maxSelect,
  position: modifierGroups.position,
  itemCount,
  translationMeta: modifierGroups.translationMeta,
  createdAt: modifierGroups.createdAt,
  updatedAt: modifierGroups.updatedAt,
};

const optionColumns = {
  id: modifierOptions.id,
  groupId: modifierOptions.groupId,
  name: modifierOptions.name,
  priceDeltaMinor: modifierOptions.priceDeltaMinor,
  position: modifierOptions.position,
  isDefault: modifierOptions.isDefault,
  isAvailable: modifierOptions.isAvailable,
  addsAllergens: modifierOptions.addsAllergens,
  addsAllergensConfirmedAt: modifierOptions.addsAllergensConfirmedAt,
};

/** The same allergens, in any order. */
function sameAllergens(a: readonly AllergenCode[], b: readonly AllergenCode[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((code) => set.has(code));
}

/**
 * Groups of options of the current tenant and their options (P2-T05, DATA_MODEL §6). A group is
 * the restaurant's, shared by any of its dishes. Deleted groups and options stay for the audit
 * trail and for orders that name them, and are left out of every read. Writes that number
 * positions run after `MenuCategoriesRepository.lockRestaurant`. Every query also names the
 * organisation; RLS is the backstop.
 */
export class ModifierGroupsRepository extends BaseTenantRepository {
  private live(restaurantId: string) {
    return and(
      eq(modifierGroups.organizationId, this.organizationId),
      eq(modifierGroups.restaurantId, restaurantId),
      isNull(modifierGroups.deletedAt),
    );
  }

  private async withOptions(
    rows: Omit<ModifierGroupRow, 'options'>[],
  ): Promise<ModifierGroupRow[]> {
    if (rows.length === 0) return [];
    const options = await this.tx
      .select(optionColumns)
      .from(modifierOptions)
      .where(
        and(
          eq(modifierOptions.organizationId, this.organizationId),
          inArray(
            modifierOptions.groupId,
            rows.map((row) => row.id),
          ),
          isNull(modifierOptions.deletedAt),
        ),
      )
      .orderBy(asc(modifierOptions.position), asc(modifierOptions.id));
    return rows.map((row) => ({
      ...row,
      options: options.filter((option) => option.groupId === row.id),
    }));
  }

  /** Every live group of the restaurant, in its order. */
  async list(restaurantId: string): Promise<ModifierGroupRow[]> {
    const rows = await this.tx
      .select(columns)
      .from(modifierGroups)
      .where(this.live(restaurantId))
      .orderBy(asc(modifierGroups.position), asc(modifierGroups.id));
    return this.withOptions(rows);
  }

  async find(restaurantId: string, groupId: string): Promise<ModifierGroupRow | undefined> {
    const rows = await this.tx
      .select(columns)
      .from(modifierGroups)
      .where(and(this.live(restaurantId), eq(modifierGroups.id, groupId)));
    const [row] = await this.withOptions(rows);
    return row;
  }

  /** The live groups among `groupIds`. */
  async liveIds(restaurantId: string, groupIds: readonly string[]): Promise<Set<string>> {
    if (groupIds.length === 0) return new Set();
    const rows = await this.tx
      .select({ id: modifierGroups.id })
      .from(modifierGroups)
      .where(and(this.live(restaurantId), inArray(modifierGroups.id, [...groupIds])));
    return new Set(rows.map((row) => row.id));
  }

  /** The live option and its live group. */
  async findOption(restaurantId: string, optionId: string): Promise<ModifierOptionRow | undefined> {
    const [row] = await this.tx
      .select(optionColumns)
      .from(modifierOptions)
      .innerJoin(modifierGroups, eq(modifierGroups.id, modifierOptions.groupId))
      .where(
        and(
          this.live(restaurantId),
          eq(modifierOptions.organizationId, this.organizationId),
          eq(modifierOptions.id, optionId),
          isNull(modifierOptions.deletedAt),
        ),
      );
    return row;
  }

  /** The live dishes the group is on, in ID order. */
  async itemIds(restaurantId: string, groupId: string): Promise<string[]> {
    const rows = await this.tx
      .select({ id: menuItemModifierGroups.itemId })
      .from(menuItemModifierGroups)
      .innerJoin(
        menuItems,
        and(eq(menuItems.id, menuItemModifierGroups.itemId), isNull(menuItems.deletedAt)),
      )
      .where(
        and(
          eq(menuItemModifierGroups.organizationId, this.organizationId),
          eq(menuItemModifierGroups.restaurantId, restaurantId),
          eq(menuItemModifierGroups.groupId, groupId),
        ),
      )
      .orderBy(asc(menuItemModifierGroups.itemId));
    return rows.map((row) => row.id);
  }

  /** At the end of the restaurant's list, without options. Call `lockRestaurant` first. */
  async create(
    restaurantId: string,
    input: Required<ModifierGroupChanges> & { name: LocalizedText },
  ): Promise<string> {
    const [created] = await this.tx
      .insert(modifierGroups)
      .values({
        organizationId: this.organizationId,
        restaurantId,
        ...input,
        position: sql`(
          select coalesce(max(g.position) + 1, 0) from modifier_groups g
           where g.organization_id = ${this.organizationId}
             and g.restaurant_id = ${restaurantId}
             and g.deleted_at is null
        )`,
      })
      .returning({ id: modifierGroups.id });
    if (!created) throw new Error('modifier group insert returned no row');
    return created.id;
  }

  async update(
    restaurantId: string,
    groupId: string,
    changes: ModifierGroupChanges,
  ): Promise<boolean> {
    const updated = await this.tx
      .update(modifierGroups)
      .set(changes)
      .where(and(this.live(restaurantId), eq(modifierGroups.id, groupId)))
      .returning({ id: modifierGroups.id });
    return updated.length > 0;
  }

  /**
   * Who wrote the languages of these fields, after an owner saved them (`marksAfterEdit`). Fields not
   * named keep their marks, and one with none is left alone.
   */
  async mark(restaurantId: string, groupId: string, marks: TranslationMeta): Promise<void> {
    await this.tx
      .update(modifierGroups)
      .set({
        translationMeta: sql`${modifierGroups.translationMeta} || ${JSON.stringify(marks)}::jsonb`,
      })
      .where(
        and(
          this.live(restaurantId),
          eq(modifierGroups.id, groupId),
          sql`${modifierGroups.translationMeta} <> '{}'::jsonb`,
        ),
      );
  }

  /** Marks the group changed (its options were); the trigger sets `updated_at`. */
  async touch(restaurantId: string, groupId: string): Promise<void> {
    await this.tx
      .update(modifierGroups)
      .set({ position: sql`${modifierGroups.position}` })
      .where(and(this.live(restaurantId), eq(modifierGroups.id, groupId)));
  }

  /**
   * Soft-deletes the group and its options, and takes it off every dish. Returns false when it
   * was not a live group of the restaurant.
   */
  async softDelete(restaurantId: string, groupId: string): Promise<boolean> {
    const deleted = await this.tx
      .update(modifierGroups)
      .set({ deletedAt: sql`now()` })
      .where(and(this.live(restaurantId), eq(modifierGroups.id, groupId)))
      .returning({ id: modifierGroups.id });
    if (deleted.length === 0) return false;
    await this.tx
      .update(modifierOptions)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          eq(modifierOptions.organizationId, this.organizationId),
          eq(modifierOptions.groupId, groupId),
          isNull(modifierOptions.deletedAt),
        ),
      );
    await this.tx
      .delete(menuItemModifierGroups)
      .where(
        and(
          eq(menuItemModifierGroups.organizationId, this.organizationId),
          eq(menuItemModifierGroups.groupId, groupId),
        ),
      );
    return true;
  }

  /**
   * Replaces the group's live options with `options`, in that order: one with a known `id` is
   * updated in place, one without is created unconfirmed, and a live one left out is
   * soft-deleted (orders that name it keep it). A kept option whose allergens change loses its
   * confirmation (ALLERGEN_SAFETY §3.7). The caller checks that every `id` is one of the group's
   * live options, and reconciles the dishes the group is on.
   */
  async replaceOptions(
    restaurantId: string,
    groupId: string,
    options: readonly ModifierOptionInput[],
  ): Promise<void> {
    const current = new Map(
      (
        await this.tx
          .select({ id: modifierOptions.id, addsAllergens: modifierOptions.addsAllergens })
          .from(modifierOptions)
          .where(
            and(
              eq(modifierOptions.organizationId, this.organizationId),
              eq(modifierOptions.groupId, groupId),
              isNull(modifierOptions.deletedAt),
            ),
          )
      ).map((row) => [row.id, row.addsAllergens]),
    );
    const kept = options.flatMap((option) => (option.id ? [option.id] : []));
    await this.tx
      .update(modifierOptions)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          eq(modifierOptions.organizationId, this.organizationId),
          eq(modifierOptions.groupId, groupId),
          isNull(modifierOptions.deletedAt),
          ...(kept.length > 0 ? [notInArray(modifierOptions.id, kept)] : []),
        ),
      );
    for (const [position, option] of options.entries()) {
      const values = {
        name: option.name,
        priceDeltaMinor: option.priceDeltaMinor,
        isDefault: option.isDefault,
        isAvailable: option.isAvailable,
        addsAllergens: [...option.addsAllergens],
        position,
      };
      const before = option.id ? current.get(option.id) : undefined;
      if (option.id && before) {
        await this.tx
          .update(modifierOptions)
          .set({
            ...values,
            ...(sameAllergens(before, option.addsAllergens)
              ? {}
              : { addsAllergensConfirmedAt: null }),
          })
          .where(
            and(
              eq(modifierOptions.organizationId, this.organizationId),
              eq(modifierOptions.groupId, groupId),
              eq(modifierOptions.id, option.id),
            ),
          );
      } else {
        await this.tx.insert(modifierOptions).values({
          organizationId: this.organizationId,
          restaurantId,
          groupId,
          ...values,
        });
      }
    }
  }

  /**
   * The "86" switch for one live option of a live group (ADR-042). Returns false when there is
   * no such option or it already has that state, so only a real change is audited and sent.
   */
  async setOptionAvailability(
    restaurantId: string,
    optionId: string,
    isAvailable: boolean,
  ): Promise<boolean> {
    const option = await this.findOption(restaurantId, optionId);
    if (!option || option.isAvailable === isAvailable) return false;
    const updated = await this.tx
      .update(modifierOptions)
      .set({ isAvailable })
      .where(
        and(
          eq(modifierOptions.organizationId, this.organizationId),
          eq(modifierOptions.restaurantId, restaurantId),
          eq(modifierOptions.id, optionId),
          isNull(modifierOptions.deletedAt),
        ),
      )
      .returning({ id: modifierOptions.id });
    return updated.length > 0;
  }

  /** Records that the owner confirmed the option's allergen impact as it stands. */
  async confirmOptionAllergens(restaurantId: string, optionId: string): Promise<boolean> {
    const confirmed = await this.tx
      .update(modifierOptions)
      .set({ addsAllergensConfirmedAt: sql`now()` })
      .where(
        and(
          eq(modifierOptions.organizationId, this.organizationId),
          eq(modifierOptions.restaurantId, restaurantId),
          eq(modifierOptions.id, optionId),
          isNull(modifierOptions.deletedAt),
        ),
      )
      .returning({ id: modifierOptions.id });
    return confirmed.length > 0;
  }
}
