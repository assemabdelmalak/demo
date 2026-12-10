import { Injectable } from '@nestjs/common';

import {
  type AllergenRowChange,
  type DishAllergensRow,
  MenuAllergensRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
} from '@radd/db';
import {
  ALLERGEN_CODES,
  allAllergensSet,
  type AllergenMatrix,
  type AllergenMatrixQuery,
  assertCan,
  type BulkSetAllergenInput,
  type ConfirmDishAllergensInput,
  type DishAllergensList,
  type DishAllergensView,
  DomainError,
  type MemberActor,
  type SetDishAllergensInput,
  type SuggestAllergensInput,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { AllergenSuggester } from './allergen-suggestions';
import { canonical, toDishAllergensView } from './menu-views';

const restaurantNotFound = () => new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
const itemNotFound = () => new DomainError('NOT_FOUND', { detail: 'Dish not found' });

/** The rows a change names, as the audit log keeps them. */
function auditRows(row: DishAllergensRow, codes: ReadonlySet<string>) {
  return row.allergens
    .filter((allergen) => codes.has(allergen.allergen))
    .map(({ allergen, status, statusSetAt, notes }) => ({
      allergen,
      status,
      statusSetAt: statusSetAt?.toISOString() ?? null,
      notes,
    }));
}

/** The dish's confirmation as the audit log keeps it. */
function confirmation(row: DishAllergensRow) {
  return {
    allergensConfirmedAt: row.allergensConfirmedAt?.toISOString() ?? null,
    allergensNeedReview: row.allergensNeedReview,
  };
}

/**
 * The allergen workflow of a dish (ALLERGEN_SAFETY §3, ADR-039, P2-T07). The owner or a manager
 * sets statuses and notes (`allergens.edit`), which never confirms anything, and confirms all 14
 * at once (`allergens.confirm`) for the dish exactly as their screen showed it. Every write takes
 * the restaurant's menu lock first, as every other change to what a confirmation vouches for
 * does, so a confirmation can never vouch for a recipe that is changing under it. Status and note
 * changes end with `reconcile`, the one rule that clears a confirmation they invalidate. A save
 * that changes nothing writes and audits nothing.
 *
 * Reading the owner's working statuses also needs `allergens.edit`: they are drafts until
 * confirmed, and staff learn allergen facts from the published menu, never from drafts.
 */
@Injectable()
export class MenuAllergensService {
  constructor(
    private readonly allergens: MenuAllergensRepository,
    private readonly items: MenuItemsRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly suggester: AllergenSuggester,
    private readonly audit: AuditService,
  ) {}

  private async lockFor(restaurantId: string): Promise<void> {
    if (!(await this.categories.lockRestaurant(restaurantId))) throw restaurantNotFound();
  }

  private async row(restaurantId: string, itemId: string): Promise<DishAllergensRow> {
    const row = await this.allergens.dish(restaurantId, itemId);
    if (!row) throw itemNotFound();
    return row;
  }

  /** The live dishes named by `itemIds`, in menu order; every ID must be one (`400`). */
  private async rowsFor(
    restaurantId: string,
    itemIds: readonly string[],
  ): Promise<DishAllergensRow[]> {
    const rows = await this.allergens.dishes(restaurantId, itemIds);
    const found = new Set(rows.map((row) => row.id));
    itemIds.forEach((id, index) => {
      if (!found.has(id)) {
        throw new DomainError('VALIDATION_FAILED', {
          errors: [{ path: `itemIds.${String(index)}`, message: 'Dish not found' }],
        });
      }
    });
    return rows;
  }

  async get(actor: MemberActor, restaurantId: string, itemId: string): Promise<DishAllergensView> {
    assertCan(actor, 'allergens.edit');
    return toDishAllergensView(await this.row(restaurantId, itemId));
  }

  /**
   * Every dish in menu order with its 14 allergens, filtered as asked, and counts over all of
   * them (ALLERGEN_SAFETY §3.8).
   */
  async matrix(
    actor: MemberActor,
    restaurantId: string,
    query: AllergenMatrixQuery,
  ): Promise<AllergenMatrix> {
    assertCan(actor, 'allergens.edit');
    const all = (await this.allergens.dishes(restaurantId)).map(toDishAllergensView);
    const hasUnknown = (dish: DishAllergensView) =>
      dish.allergens.some((allergen) => allergen.status === 'unknown');
    const keep: Record<NonNullable<AllergenMatrixQuery['filter']>, typeof hasUnknown> = {
      needs_confirmation: (dish) => !dish.confirmed,
      confirmed: (dish) => dish.confirmed,
      has_unknown: hasUnknown,
    };
    const confirmed = all.filter((dish) => dish.confirmed).length;
    return {
      items: query.filter ? all.filter(keep[query.filter]) : all,
      counts: {
        dishes: all.length,
        confirmed,
        needsConfirmation: all.length - confirmed,
        hasUnknown: all.filter(hasUnknown).length,
      },
    };
  }

  /**
   * Sets the statuses and notes the request names and nothing else. A status sent counts as
   * chosen now, `unknown` included; sending the status a row already has, once chosen, changes
   * nothing. A change to a confirmed dish clears its confirmation (the fingerprint covers
   * statuses and notes), and the audit entry says so.
   */
  async set(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    input: SetDishAllergensInput,
  ): Promise<DishAllergensView> {
    assertCan(actor, 'allergens.edit');
    await this.lockFor(restaurantId);
    const before = await this.row(restaurantId, itemId);
    const current = new Map(before.allergens.map((row) => [row.allergen, row]));
    const changes: AllergenRowChange[] = [];
    for (const code of ALLERGEN_CODES) {
      const row = current.get(code);
      if (!row) throw new Error(`dish ${itemId} has no ${code} row`);
      const status = input.statuses?.[code];
      const notes = input.notes?.[code];
      const change: AllergenRowChange = { allergen: code };
      if (status !== undefined && (status !== row.status || row.statusSetAt === null)) {
        change.status = status;
      }
      if (notes !== undefined && canonical(notes) !== canonical(row.notes)) change.notes = notes;
      if (change.status !== undefined || change.notes !== undefined) changes.push(change);
    }
    if (changes.length === 0) return toDishAllergensView(before);

    await this.allergens.applyChanges(itemId, changes);
    const invalidated = (await this.allergens.reconcile([itemId])).includes(itemId);
    // What diners will be shown can change with any status or note; a needless bump costs nothing.
    await this.items.bumpContent(restaurantId, itemId);
    const after = await this.row(restaurantId, itemId);
    await this.recordUpdate(restaurantId, before, after, changes, invalidated);
    return toDishAllergensView(after);
  }

  private async recordUpdate(
    restaurantId: string,
    before: DishAllergensRow,
    after: DishAllergensRow,
    changes: readonly AllergenRowChange[],
    invalidated: boolean,
  ): Promise<void> {
    const codes = new Set(changes.map((change) => change.allergen));
    await this.audit.record(
      {
        action: 'allergens.update',
        entityType: 'menu_item',
        entityId: before.id,
        before: {
          allergens: auditRows(before, codes),
          ...(invalidated ? confirmation(before) : {}),
        },
        after: {
          allergens: auditRows(after, codes),
          ...(invalidated ? confirmation(after) : {}),
        },
      },
      { restaurantId },
    );
  }

  /**
   * The owner vouches for all 14 statuses of the dish as it is (ALLERGEN_SAFETY §3.3, §3.4).
   * `basisHash` is the fingerprint their screen showed: when the dish changed since (its recipe,
   * options or statuses), `409 ALLERGENS_CHANGED`; when a status was never chosen,
   * `409 ALLERGENS_INCOMPLETE` with the allergens still to choose. Confirming a dish whose
   * confirmation already stands changes nothing.
   *
   * The options on the dish are confirmed on their own (§3.7): a dish can be confirmed while an
   * option's impact is not, and diners are then told that option's impact is not confirmed.
   */
  async confirm(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    input: ConfirmDishAllergensInput,
  ): Promise<DishAllergensView> {
    assertCan(actor, 'allergens.confirm');
    // Under these locks no other save can change the dish between this check and the write.
    await this.lockFor(restaurantId);
    if (!(await this.allergens.lockDish(restaurantId, itemId))) throw itemNotFound();
    const before = await this.row(restaurantId, itemId);
    if (before.currentBasisHash !== input.basisHash) {
      throw new DomainError('ALLERGENS_CHANGED', {
        detail: 'The dish changed since your screen was loaded; check its allergens again',
      });
    }
    if (!allAllergensSet(before.allergens)) {
      throw new DomainError('ALLERGENS_INCOMPLETE', {
        extensions: {
          missing: before.allergens
            .filter((row) => row.statusSetAt === null)
            .map((row) => row.allergen),
        },
      });
    }
    const view = toDishAllergensView(before);
    if (view.confirmed) return view;

    await this.allergens.confirm(restaurantId, itemId, actor.userId, before.currentBasisHash);
    const after = await this.row(restaurantId, itemId);
    const all = new Set<string>(ALLERGEN_CODES);
    await this.audit.record(
      {
        action: 'allergens.confirm',
        entityType: 'menu_item',
        entityId: itemId,
        before: { allergens: auditRows(before, all), ...confirmation(before) },
        after: {
          allergens: auditRows(after, all),
          ...confirmation(after),
          basisHash: after.storedBasisHash,
        },
      },
      { restaurantId },
    );
    return toDishAllergensView(after);
  }

  /**
   * One allergen set to one status on several dishes: a matrix column (ALLERGEN_SAFETY §3.8).
   * Never confirms; each dish that changes gets its own audit entry, and a confirmed dish whose
   * status changes loses its confirmation like any other edit.
   */
  async bulkSet(
    actor: MemberActor,
    restaurantId: string,
    input: BulkSetAllergenInput,
  ): Promise<DishAllergensList> {
    assertCan(actor, 'allergens.edit');
    await this.lockFor(restaurantId);
    const before = await this.rowsFor(restaurantId, input.itemIds);
    const changed: DishAllergensRow[] = [];
    for (const dish of before) {
      const row = dish.allergens.find((allergen) => allergen.allergen === input.allergen);
      if (!row) throw new Error(`dish ${dish.id} has no ${input.allergen} row`);
      if (row.status === input.status && row.statusSetAt !== null) continue;
      await this.allergens.applyChanges(dish.id, [
        { allergen: input.allergen, status: input.status },
      ]);
      changed.push(dish);
    }
    if (changed.length === 0) return { items: before.map(toDishAllergensView) };

    const ids = changed.map((dish) => dish.id);
    const invalidated = new Set(await this.allergens.reconcile(ids));
    await this.items.bumpContent(restaurantId, ids);
    const after = await this.allergens.dishes(restaurantId, input.itemIds);
    const afterById = new Map(after.map((dish) => [dish.id, dish]));
    for (const dish of changed) {
      const now = afterById.get(dish.id);
      if (!now) throw itemNotFound();
      await this.recordUpdate(
        restaurantId,
        dish,
        now,
        [{ allergen: input.allergen, status: input.status }],
        invalidated.has(dish.id),
      );
    }
    return { items: after.map(toDishAllergensView) };
  }

  /**
   * Asks the suggestion source about these dishes and stores what it suggests beside the
   * owner's statuses; nothing else changes. Until P6-T05 the source is a stub that suggests
   * nothing.
   */
  async suggest(
    actor: MemberActor,
    restaurantId: string,
    input: SuggestAllergensInput,
  ): Promise<DishAllergensList> {
    assertCan(actor, 'allergens.edit');
    await this.rowsFor(restaurantId, input.itemIds);
    const suggestions = await this.suggester.suggest(restaurantId, input.itemIds);
    for (const itemId of input.itemIds) {
      const forDish = suggestions.get(itemId) ?? [];
      if (forDish.length > 0) await this.allergens.storeSuggestions(itemId, forDish);
    }
    return {
      items: (await this.allergens.dishes(restaurantId, input.itemIds)).map(toDishAllergensView),
    };
  }
}
