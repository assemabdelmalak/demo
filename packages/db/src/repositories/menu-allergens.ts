import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  type AiAllergenSuggestion,
  ALLERGEN_CODES,
  type AllergenBasisInput,
  type AllergenCode,
  type AllergenStatus,
  type LocalizedText,
  type SuggestionSource,
} from '@radd/shared';
import { allergenBasisHash } from '@radd/shared/node';

import {
  menuCategories,
  menuItemAllergens,
  menuItemIngredients,
  menuItemModifierGroups,
  menuItems,
  modifierGroups,
  modifierOptions,
} from '../schema/menu.js';
import { BaseTenantRepository, type DbTransaction } from '../tenant.js';

/** Groups `rows` by `key`, keeping their order. */
function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(key(row));
    if (list) list.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/**
 * The allergen bases of the given dishes (keyed by ID, with their descriptions), read as
 * `allergenBasisHash` expects them (ADR-039): ingredients in position order, live attached groups
 * with their live options, the dish's allergen rows.
 */
async function loadAllergenBases(
  tx: DbTransaction,
  organizationId: string,
  descriptions: ReadonlyMap<string, LocalizedText | null>,
): Promise<Map<string, AllergenBasisInput>> {
  const ids = [...descriptions.keys()];
  if (ids.length === 0) return new Map();

  const ingredients = await tx
    .select({
      itemId: menuItemIngredients.itemId,
      name: menuItemIngredients.name,
      isKey: menuItemIngredients.isKey,
      isRemovable: menuItemIngredients.isRemovable,
    })
    .from(menuItemIngredients)
    .where(
      and(
        eq(menuItemIngredients.organizationId, organizationId),
        inArray(menuItemIngredients.itemId, ids),
      ),
    )
    .orderBy(
      asc(menuItemIngredients.itemId),
      asc(menuItemIngredients.position),
      asc(menuItemIngredients.id),
    );

  const attached = await tx
    .select({ itemId: menuItemModifierGroups.itemId, groupId: menuItemModifierGroups.groupId })
    .from(menuItemModifierGroups)
    .innerJoin(
      modifierGroups,
      and(eq(modifierGroups.id, menuItemModifierGroups.groupId), isNull(modifierGroups.deletedAt)),
    )
    .where(
      and(
        eq(menuItemModifierGroups.organizationId, organizationId),
        inArray(menuItemModifierGroups.itemId, ids),
      ),
    );

  const groupIds = [...new Set(attached.map((row) => row.groupId))];
  const options =
    groupIds.length === 0
      ? []
      : await tx
          .select({
            groupId: modifierOptions.groupId,
            id: modifierOptions.id,
            addsAllergens: modifierOptions.addsAllergens,
          })
          .from(modifierOptions)
          .where(
            and(
              eq(modifierOptions.organizationId, organizationId),
              inArray(modifierOptions.groupId, groupIds),
              isNull(modifierOptions.deletedAt),
            ),
          );

  const allergens = await tx
    .select({
      itemId: menuItemAllergens.itemId,
      allergen: menuItemAllergens.allergen,
      status: menuItemAllergens.status,
      notes: menuItemAllergens.notes,
    })
    .from(menuItemAllergens)
    .where(
      and(
        eq(menuItemAllergens.organizationId, organizationId),
        inArray(menuItemAllergens.itemId, ids),
      ),
    );

  const ingredientsOf = groupBy(ingredients, (row) => row.itemId);
  const groupsOf = groupBy(attached, (row) => row.itemId);
  const optionsOf = groupBy(options, (row) => row.groupId);
  const allergensOf = groupBy(allergens, (row) => row.itemId);

  return new Map(
    ids.map((id) => [
      id,
      {
        description: descriptions.get(id) ?? null,
        ingredients: (ingredientsOf.get(id) ?? []).map(({ name, isKey, isRemovable }) => ({
          name,
          isKey,
          isRemovable,
        })),
        modifierGroups: (groupsOf.get(id) ?? []).map(({ groupId }) => ({
          id: groupId,
          options: (optionsOf.get(groupId) ?? []).map((option) => ({
            id: option.id,
            addsAllergens: option.addsAllergens,
          })),
        })),
        allergens: (allergensOf.get(id) ?? []).map(({ allergen, status, notes }) => ({
          allergen,
          status,
          notes,
        })),
      },
    ]),
  );
}

/**
 * The one rule for keeping allergen confirmations honest (ADR-039, ALLERGEN_SAFETY §3.5). Every
 * write that can change what a confirmation vouches for (descriptions, ingredients, attached
 * groups, an option's allergens, deleting a group or option, statuses, notes) calls this in its
 * own transaction, after the change. It locks the dishes in ID order, recomputes each confirmed
 * dish's fingerprint and, where it no longer matches the one stored at confirmation, clears the
 * confirmation on the dish and its 14 rows and flags the dish for review. A save that changes
 * nothing leaves the fingerprint, and so the confirmation, as it was.
 *
 * Returns the dishes whose confirmation it cleared.
 */
export async function reconcileAllergenConfirmation(
  tx: DbTransaction,
  organizationId: string,
  itemIds: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(itemIds)];
  if (unique.length === 0) return [];
  const dishes = await tx
    .select({
      id: menuItems.id,
      description: menuItems.description,
      confirmedAt: menuItems.allergensConfirmedAt,
      basisHash: menuItems.allergensBasisHash,
    })
    .from(menuItems)
    .where(and(eq(menuItems.organizationId, organizationId), inArray(menuItems.id, unique)))
    .orderBy(asc(menuItems.id))
    .for('update');

  const confirmed = dishes.filter((dish) => dish.confirmedAt !== null);
  if (confirmed.length === 0) return [];
  const bases = await loadAllergenBases(
    tx,
    organizationId,
    new Map(confirmed.map((dish) => [dish.id, dish.description])),
  );
  const stale = confirmed
    .filter((dish) => {
      const basis = bases.get(dish.id);
      // A confirmed dish always has a basis; no basis would mean nothing vouches for it.
      return !basis || allergenBasisHash(basis) !== dish.basisHash;
    })
    .map((dish) => dish.id);
  if (stale.length === 0) return [];

  await tx
    .update(menuItems)
    .set({
      allergensConfirmedAt: null,
      allergensConfirmedBy: null,
      allergensBasisHash: null,
      allergensNeedReview: true,
    })
    .where(and(eq(menuItems.organizationId, organizationId), inArray(menuItems.id, stale)));
  await tx
    .update(menuItemAllergens)
    .set({ confirmedAt: null, confirmedByUserId: null })
    .where(
      and(
        eq(menuItemAllergens.organizationId, organizationId),
        inArray(menuItemAllergens.itemId, stale),
      ),
    );
  return stale;
}

export interface AllergenRow {
  allergen: AllergenCode;
  status: AllergenStatus;
  statusSetAt: Date | null;
  confirmedAt: Date | null;
}

/** One allergen row as the owner works on it, with any stored suggestion. */
export interface DishAllergenRow extends AllergenRow {
  notes: LocalizedText | null;
  suggestedStatus: AllergenStatus | null;
  suggestionSource: SuggestionSource | null;
  suggestionReason: LocalizedText | null;
  suggestionConfidence: number | null;
}

/** A dish's allergen state: its 14 rows and the fingerprint of the dish as it is now. */
export interface DishAllergensRow {
  id: string;
  categoryId: string;
  name: LocalizedText;
  allergensConfirmedAt: Date | null;
  allergensNeedReview: boolean;
  /** The last confirmation, kept when a change clears it; null if never confirmed. */
  allergensLastConfirmedAt: Date | null;
  /** The dish's `content_version`, so a screen can tell its copy of the dish is old. */
  contentVersion: number;
  /** The fingerprint stored when the dish was confirmed; null while it is not. */
  storedBasisHash: string | null;
  /** The fingerprint computed now (`allergenBasisHash`). */
  currentBasisHash: string;
  /** In ALLERGEN_CODES order. */
  allergens: DishAllergenRow[];
}

/** What a write changes on one allergen row. */
export interface AllergenRowChange {
  allergen: AllergenCode;
  /** A new status, which counts as chosen now. */
  status?: AllergenStatus;
  /** A new note; null removes it. */
  notes?: LocalizedText | null;
}

const ALLERGEN_ORDER = new Map(ALLERGEN_CODES.map((code, index) => [code, index]));

/**
 * A dish's 14 allergen rows (ALLERGEN_SAFETY, DATA_MODEL §6). P2-T04 creates them; P2-T07 sets
 * statuses and notes and confirms them. Every query names the organisation; RLS is the backstop.
 * Writes that can touch what a confirmation vouches for run under
 * `MenuCategoriesRepository.lockRestaurant` and end with `reconcile`.
 */
export class MenuAllergensRepository extends BaseTenantRepository {
  /** A new dish's 14 rows: `unknown`, not set, not confirmed (ALLERGEN_SAFETY §3.1). */
  async createUnknownRows(restaurantId: string, itemId: string): Promise<void> {
    await this.tx.insert(menuItemAllergens).values(
      ALLERGEN_CODES.map((allergen) => ({
        organizationId: this.organizationId,
        restaurantId,
        itemId,
        allergen,
      })),
    );
  }

  async rows(itemId: string): Promise<AllergenRow[]> {
    return this.tx
      .select({
        allergen: menuItemAllergens.allergen,
        status: menuItemAllergens.status,
        statusSetAt: menuItemAllergens.statusSetAt,
        confirmedAt: menuItemAllergens.confirmedAt,
      })
      .from(menuItemAllergens)
      .where(
        and(
          eq(menuItemAllergens.organizationId, this.organizationId),
          eq(menuItemAllergens.itemId, itemId),
        ),
      )
      .orderBy(asc(menuItemAllergens.allergen));
  }

  /**
   * The allergen state of live dishes, in menu order: the dishes among `itemIds`, or with
   * `itemIds` left out every live dish of a live category (the matrix).
   */
  async dishes(restaurantId: string, itemIds?: readonly string[]): Promise<DishAllergensRow[]> {
    if (itemIds?.length === 0) return [];
    const dishes = await this.tx
      .select({
        id: menuItems.id,
        categoryId: menuItems.categoryId,
        name: menuItems.name,
        description: menuItems.description,
        allergensConfirmedAt: menuItems.allergensConfirmedAt,
        allergensNeedReview: menuItems.allergensNeedReview,
        allergensLastConfirmedAt: menuItems.allergensLastConfirmedAt,
        contentVersion: menuItems.contentVersion,
        storedBasisHash: menuItems.allergensBasisHash,
      })
      .from(menuItems)
      .innerJoin(
        menuCategories,
        and(
          eq(menuCategories.id, menuItems.categoryId),
          itemIds ? undefined : isNull(menuCategories.deletedAt),
        ),
      )
      .where(
        and(
          eq(menuItems.organizationId, this.organizationId),
          eq(menuItems.restaurantId, restaurantId),
          isNull(menuItems.deletedAt),
          itemIds ? inArray(menuItems.id, [...itemIds]) : undefined,
        ),
      )
      .orderBy(
        asc(menuCategories.position),
        asc(menuCategories.id),
        asc(menuItems.position),
        asc(menuItems.id),
      );
    if (dishes.length === 0) return [];

    const ids = dishes.map((dish) => dish.id);
    const rows = await this.tx
      .select({
        itemId: menuItemAllergens.itemId,
        allergen: menuItemAllergens.allergen,
        status: menuItemAllergens.status,
        statusSetAt: menuItemAllergens.statusSetAt,
        confirmedAt: menuItemAllergens.confirmedAt,
        notes: menuItemAllergens.notes,
        suggestedStatus: menuItemAllergens.suggestedStatus,
        suggestionSource: menuItemAllergens.suggestionSource,
        suggestionReason: menuItemAllergens.suggestionReason,
        suggestionConfidence: menuItemAllergens.suggestionConfidence,
      })
      .from(menuItemAllergens)
      .where(
        and(
          eq(menuItemAllergens.organizationId, this.organizationId),
          inArray(menuItemAllergens.itemId, ids),
        ),
      );
    const bases = await loadAllergenBases(
      this.tx,
      this.organizationId,
      new Map(dishes.map((dish) => [dish.id, dish.description])),
    );
    const rowsOf = groupBy(rows, (row) => row.itemId);
    return dishes.map(({ description: _description, ...dish }) => {
      const basis = bases.get(dish.id);
      if (!basis) throw new Error(`no allergen basis for dish ${dish.id}`);
      return {
        ...dish,
        currentBasisHash: allergenBasisHash(basis),
        allergens: (rowsOf.get(dish.id) ?? [])
          .map(({ itemId: _itemId, ...row }) => row)
          .sort(
            (a, b) => (ALLERGEN_ORDER.get(a.allergen) ?? 0) - (ALLERGEN_ORDER.get(b.allergen) ?? 0),
          ),
      };
    });
  }

  async dish(restaurantId: string, itemId: string): Promise<DishAllergensRow | undefined> {
    const [row] = await this.dishes(restaurantId, [itemId]);
    return row;
  }

  /**
   * Locks a live dish's row until the transaction ends, so nothing changes its description or
   * confirmation while a confirmation is checked and written. False when there is no such dish.
   */
  async lockDish(restaurantId: string, itemId: string): Promise<boolean> {
    const rows = await this.tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(
        and(
          eq(menuItems.organizationId, this.organizationId),
          eq(menuItems.restaurantId, restaurantId),
          eq(menuItems.id, itemId),
          isNull(menuItems.deletedAt),
        ),
      )
      .for('update');
    return rows.length > 0;
  }

  /**
   * Applies each change to its row: a status counts as chosen now (`status_set_at`), a note
   * replaces the note. Confirmations are left to `reconcile`, which the caller runs afterwards.
   */
  async applyChanges(itemId: string, changes: readonly AllergenRowChange[]): Promise<void> {
    for (const change of changes) {
      const set = {
        ...(change.status === undefined ? {} : { status: change.status, statusSetAt: sql`now()` }),
        ...(change.notes === undefined ? {} : { notes: change.notes }),
      };
      if (Object.keys(set).length === 0) continue;
      await this.tx
        .update(menuItemAllergens)
        .set(set)
        .where(
          and(
            eq(menuItemAllergens.organizationId, this.organizationId),
            eq(menuItemAllergens.itemId, itemId),
            eq(menuItemAllergens.allergen, change.allergen),
          ),
        );
    }
  }

  /**
   * Records the owner's confirmation on the dish and its 14 rows, with the fingerprint of what
   * it vouches for, and counts it as a change diners see. The caller has locked the dish, checked
   * the fingerprint and that all 14 statuses were chosen. Returns when it was confirmed.
   */
  async confirm(
    restaurantId: string,
    itemId: string,
    userId: string,
    basisHash: string,
  ): Promise<Date> {
    const [dish] = await this.tx
      .update(menuItems)
      .set({
        allergensConfirmedAt: sql`now()`,
        allergensLastConfirmedAt: sql`now()`,
        allergensConfirmedBy: userId,
        allergensBasisHash: basisHash,
        allergensNeedReview: false,
        contentVersion: sql`${menuItems.contentVersion} + 1`,
      })
      .where(
        and(
          eq(menuItems.organizationId, this.organizationId),
          eq(menuItems.restaurantId, restaurantId),
          eq(menuItems.id, itemId),
          isNull(menuItems.deletedAt),
        ),
      )
      .returning({ confirmedAt: menuItems.allergensConfirmedAt });
    if (!dish?.confirmedAt) throw new Error(`dish ${itemId} could not be confirmed`);
    const confirmed = await this.tx
      .update(menuItemAllergens)
      .set({ confirmedAt: sql`now()`, confirmedByUserId: userId })
      .where(
        and(
          eq(menuItemAllergens.organizationId, this.organizationId),
          eq(menuItemAllergens.itemId, itemId),
        ),
      )
      .returning({ allergen: menuItemAllergens.allergen });
    if (confirmed.length !== ALLERGEN_CODES.length) {
      throw new Error(`dish ${itemId} has ${String(confirmed.length)} allergen rows, not 14`);
    }
    return dish.confirmedAt;
  }

  /**
   * Keeps what AI suggests for these dishes beside the owner's statuses (ADR-080), in place of what it
   * suggested before. Only the `suggested_*` columns change: a suggestion never sets a status, marks
   * one chosen or touches a confirmation. What the menu itself prints stays, unless AI is stricter.
   * Returns how many suggestions there are.
   */
  async keepAiSuggestions(
    answered: ReadonlyMap<string, readonly AiAllergenSuggestion[]>,
  ): Promise<number> {
    if (answered.size === 0) return 0;
    const rows = [...answered].flatMap(([itemId, suggestions]) =>
      suggestions.map(({ allergen, status, reason }) => ({ itemId, allergen, status, reason })),
    );
    await this.tx.execute(sql`
      with suggested as (
        select "itemId" as item_id, allergen, status, reason
          from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
               as r("itemId" uuid, allergen allergen_code, status allergen_status, reason jsonb)
      ), changes as (
        select a.item_id, a.allergen, s.status, nullif(s.reason, 'null'::jsonb) as reason
          from menu_item_allergens a
          left join suggested s on s.item_id = a.item_id and s.allergen = a.allergen
         where a.organization_id = ${this.organizationId}
           and a.item_id = any(${sql.param([...answered.keys()])}::uuid[])
           and case when s.status is null then a.suggestion_source = 'ai'
                    else a.suggestion_source is null or a.suggestion_source = 'ai'
                         or (s.status = 'contains' and a.suggested_status = 'may_contain') end
      )
      update menu_item_allergens a
         set suggested_status = c.status,
             suggestion_source = case when c.status is null then null
                                      else 'ai'::suggestion_source end,
             suggestion_reason = c.reason,
             suggestion_confidence = null
        from changes c
       where a.item_id = c.item_id and a.allergen = c.allergen
         and a.organization_id = ${this.organizationId}`);
    return rows.length;
  }

  /** `reconcileAllergenConfirmation` in the current tenant transaction. */
  async reconcile(itemIds: readonly string[]): Promise<string[]> {
    return reconcileAllergenConfirmation(this.tx, this.organizationId, itemIds);
  }
}
