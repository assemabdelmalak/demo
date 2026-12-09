import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import {
  ALLERGEN_CODES,
  type AllergenBasisInput,
  type AllergenCode,
  type AllergenStatus,
  type LocalizedText,
} from '@radd/shared';
import { allergenBasisHash } from '@radd/shared/node';

import {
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

/**
 * A dish's 14 allergen rows (ALLERGEN_SAFETY, DATA_MODEL §6). P2-T04 creates them and keeps
 * confirmations honest; P2-T07 sets and confirms statuses.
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

  /** `reconcileAllergenConfirmation` in the current tenant transaction. */
  async reconcile(itemIds: readonly string[]): Promise<string[]> {
    return reconcileAllergenConfirmation(this.tx, this.organizationId, itemIds);
  }
}
