import { Injectable } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuCategoriesRepository,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  cleanMeta,
  type CreateMenuCategoryInput,
  defaultLanguageNameIssues,
  type DeleteMenuCategoryQuery,
  DomainError,
  type LocalizedText,
  marksAfterEdit,
  type MemberActor,
  type MenuCategoryList,
  type MenuCategoryView,
  type ReorderMenuCategoriesInput,
  type UpdateMenuCategoryInput,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { canonical, toMenuCategoryView } from './menu-views';

const restaurantNotFound = () => new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
const categoryNotFound = () => new DomainError('NOT_FOUND', { detail: 'Category not found' });

function invalid(path: string, message: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { errors: [{ path, message }] });
}

/**
 * Menu categories (P2-T03, ADR-038). Every method runs inside the request's tenant transaction,
 * so a change and its audit entry commit together. Diners see changes at the next publish.
 */
@Injectable()
export class MenuCategoriesService {
  constructor(
    private readonly categories: MenuCategoriesRepository,
    private readonly stations: KitchenStationsRepository,
    private readonly restaurants: RestaurantsRepository,
    private readonly audit: AuditService,
  ) {}

  /** Locks the restaurant for a write that numbers positions, and checks the name rule. */
  private async lockFor(restaurantId: string): Promise<void> {
    if (!(await this.categories.lockRestaurant(restaurantId))) throw restaurantNotFound();
  }

  private async checkName(restaurantId: string, name: LocalizedText): Promise<void> {
    const restaurant = await this.restaurants.findById(restaurantId);
    if (!restaurant) throw restaurantNotFound();
    const issues = defaultLanguageNameIssues(name, restaurant.defaultLocale);
    if (issues.length > 0) {
      throw new DomainError('VALIDATION_FAILED', {
        errors: issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
    }
  }

  /** A category may only send its dishes to a station of its own restaurant. */
  private async checkStation(restaurantId: string, stationId: string | null | undefined) {
    if (stationId && !(await this.stations.exists(restaurantId, stationId))) {
      throw invalid('kitchenStationId', 'Unknown kitchen station');
    }
  }

  async list(actor: MemberActor, restaurantId: string): Promise<MenuCategoryList> {
    assertCan(actor, 'menu.read');
    const rows = await this.categories.list(restaurantId);
    return { items: rows.map(toMenuCategoryView) };
  }

  async create(
    actor: MemberActor,
    restaurantId: string,
    input: CreateMenuCategoryInput,
  ): Promise<MenuCategoryView> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    await this.checkName(restaurantId, input.name);
    await this.checkStation(restaurantId, input.kitchenStationId);
    const row = await this.categories.create(restaurantId, {
      name: input.name,
      isVisible: input.isVisible ?? true,
      availabilitySchedule: input.availabilitySchedule ?? null,
      kitchenStationId: input.kitchenStationId ?? null,
    });
    const view = toMenuCategoryView(row);
    await this.audit.record(
      {
        action: 'menu.category.create',
        entityType: 'menu_category',
        entityId: row.id,
        after: view,
      },
      { restaurantId },
    );
    return view;
  }

  async update(
    actor: MemberActor,
    restaurantId: string,
    categoryId: string,
    patch: UpdateMenuCategoryInput,
  ): Promise<MenuCategoryView> {
    assertCan(actor, 'menu.edit');
    const current = await this.categories.find(restaurantId, categoryId);
    if (!current) throw categoryNotFound();
    const before = toMenuCategoryView(current);
    const changes = Object.fromEntries(
      Object.entries(patch).filter(
        ([key, value]) => canonical(value) !== canonical(before[key as keyof MenuCategoryView]),
      ),
    ) as UpdateMenuCategoryInput;
    const keys = Object.keys(changes) as (keyof UpdateMenuCategoryInput)[];
    if (keys.length === 0) return before;
    if (changes.name) await this.checkName(restaurantId, changes.name);
    await this.checkStation(restaurantId, changes.kitchenStationId);

    const row = await this.categories.update(restaurantId, categoryId, changes);
    if (!row) throw categoryNotFound();
    const after = toMenuCategoryView(row);
    if (changes.name) {
      const marks = marksAfterEdit(before.translationMeta, 'name', [before.name], [changes.name]);
      await this.categories.mark(restaurantId, categoryId, marks);
      after.translationMeta = cleanMeta({ ...before.translationMeta, ...marks });
    }
    await this.audit.record(
      {
        action: 'menu.category.update',
        entityType: 'menu_category',
        entityId: categoryId,
        before: Object.fromEntries(keys.map((key) => [key, before[key]])),
        after: Object.fromEntries(keys.map((key) => [key, after[key]])),
      },
      { restaurantId },
    );
    return after;
  }

  /**
   * Puts every live category in the given order. A list that is not exactly the live
   * categories (one was added or deleted meanwhile) answers `409 ORDER_OUT_OF_DATE`, so nobody
   * reorders a menu they did not see.
   */
  async reorder(
    actor: MemberActor,
    restaurantId: string,
    input: ReorderMenuCategoriesInput,
  ): Promise<MenuCategoryList> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    const current = await this.categories.list(restaurantId);
    const currentIds = current.map((row) => row.id);
    const known = new Set(currentIds);
    if (input.ids.length !== currentIds.length || !input.ids.every((id) => known.has(id))) {
      throw new DomainError('ORDER_OUT_OF_DATE');
    }
    const moved = await this.categories.reorder(restaurantId, input.ids);
    if (moved > 0) {
      await this.audit.record(
        {
          action: 'menu.category.reorder',
          entityType: 'restaurant',
          entityId: restaurantId,
          before: { ids: currentIds },
          after: { ids: input.ids },
        },
        { restaurantId },
      );
    }
    return this.list(actor, restaurantId);
  }

  /**
   * Soft-deletes a category. One with dishes needs `moveItemsTo`, another live category, which
   * takes them at its end in their order; otherwise `409 CATEGORY_NOT_EMPTY` with the count.
   */
  async delete(
    actor: MemberActor,
    restaurantId: string,
    categoryId: string,
    query: DeleteMenuCategoryQuery,
  ): Promise<void> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    const current = await this.categories.find(restaurantId, categoryId);
    if (!current) throw categoryNotFound();

    let movedItemIds: string[] = [];
    if (current.itemCount > 0) {
      const target = query.moveItemsTo;
      if (!target) {
        throw new DomainError('CATEGORY_NOT_EMPTY', {
          detail: 'Move its dishes to another category first',
          extensions: { itemCount: current.itemCount },
        });
      }
      if (target === categoryId || !(await this.categories.find(restaurantId, target))) {
        throw invalid('moveItemsTo', 'Choose another category of this restaurant');
      }
      movedItemIds = await this.categories.moveItems(restaurantId, categoryId, target);
    }
    if (!(await this.categories.softDelete(restaurantId, categoryId))) throw categoryNotFound();
    await this.audit.record(
      {
        action: 'menu.category.delete',
        entityType: 'menu_category',
        entityId: categoryId,
        before: toMenuCategoryView(current),
        after: movedItemIds.length > 0 ? { movedItemIds, moveItemsTo: query.moveItemsTo } : null,
      },
      { restaurantId },
    );
  }
}
