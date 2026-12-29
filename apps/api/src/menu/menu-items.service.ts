import { Injectable } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuAllergensRepository,
  MenuCategoriesRepository,
  type MenuItemChanges,
  type MenuItemRow,
  MenuItemsRepository,
  ModifierGroupsRepository,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  type BulkMenuItemsInput,
  type CreateMenuItemInput,
  type Currency,
  defaultLanguageNameIssues,
  dishPriceIssues,
  type DishVariantInput,
  dishVariantIssues,
  DomainError,
  ingredientIssues,
  type Locale,
  type LocalizedText,
  marksAfterEdit,
  type MemberActor,
  type MenuItemAvailabilityInput,
  type MenuItemList,
  type MenuItemView,
  type MenuRuleIssue,
  type ReorderMenuItemsInput,
  type ReplaceMenuItemIngredientsInput,
  type ReplaceMenuItemModifierGroupsInput,
  type ReplaceMenuItemVariantsInput,
  type UpdateMenuItemInput,
} from '@radd/shared';

import { AssetImagesService } from '../assets/asset-images.service';
import { AuditService } from '../audit/audit.service';
import { LiveAvailability } from '../availability/live-availability';
import { canonical, toMenuItemView } from './menu-views';

const restaurantNotFound = () => new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
const categoryNotFound = () => new DomainError('NOT_FOUND', { detail: 'Category not found' });
const itemNotFound = () => new DomainError('NOT_FOUND', { detail: 'Dish not found' });

function invalid(path: string, message: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { errors: [{ path, message }] });
}

function assertNoIssues(issues: readonly MenuRuleIssue[]): void {
  if (issues.length > 0) {
    throw new DomainError('VALIDATION_FAILED', {
      errors: issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
}

/** Tags are sets: the same tags in another order are no change. */
function comparable(key: string, value: unknown): string {
  return (key === 'dietTags' || key === 'itemTags') && Array.isArray(value)
    ? canonical([...(value as string[])].sort())
    : canonical(value);
}

/**
 * Fields a diner never sees: changing only these leaves `content_version` as it is. A dish's
 * place in its category is not a field here either; reordering changes no dish's content.
 */
const KITCHEN_ONLY_FIELDS = new Set<keyof UpdateMenuItemInput>(['kitchenStationId']);

function pick(view: MenuItemView, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, view[key as keyof MenuItemView]]));
}

/** The sizes as a request names them, to tell an unchanged save from a real one. */
function variantKey(variants: readonly (DishVariantInput & { id?: string | undefined })[]) {
  return canonical(
    variants.map(({ id, name, priceMinor, isDefault }) => ({
      id: id ?? null,
      name,
      priceMinor,
      isDefault,
    })),
  );
}

/** The ingredients as a request names them, to tell an unchanged save from a real one. */
function ingredientKey(
  ingredients: readonly {
    id?: string | undefined;
    name: unknown;
    isKey: boolean;
    isRemovable: boolean;
  }[],
) {
  return canonical(
    ingredients.map(({ id, name, isKey, isRemovable }) => ({
      id: id ?? null,
      name,
      isKey,
      isRemovable,
    })),
  );
}

/** Which languages of a list are still the machine's after this save (ADR-079). */
const listMarks = (
  current: MenuItemRow,
  field: 'variants' | 'ingredients',
  next: readonly { name: LocalizedText }[],
) =>
  marksAfterEdit(
    current.translationMeta,
    field,
    current[field].map(({ name }) => name),
    next.map(({ name }) => name),
  );

interface MenuRules {
  defaultLocale: Locale;
  baseCurrency: Currency;
}

/**
 * Dishes, their sizes (P2-T04), ingredients (P2-T06) and groups of options (P2-T05), ADR-038.
 * Every method runs inside the request's tenant transaction, so a change and its audit entry
 * commit together; diners see changes at the next publish (P2-T08). A save that changes nothing
 * writes and audits nothing. A change to the description, the ingredients or the groups asks for
 * the allergens to be confirmed again when it changes what the confirmation vouched for
 * (ALLERGEN_SAFETY §3.5, ADR-039).
 */
@Injectable()
export class MenuItemsService {
  constructor(
    private readonly items: MenuItemsRepository,
    private readonly allergens: MenuAllergensRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly stations: KitchenStationsRepository,
    private readonly groups: ModifierGroupsRepository,
    private readonly restaurants: RestaurantsRepository,
    private readonly images: AssetImagesService,
    private readonly audit: AuditService,
    private readonly availability: LiveAvailability,
  ) {}

  /** Locks the restaurant for a write that numbers positions. */
  private async lockFor(restaurantId: string): Promise<void> {
    if (!(await this.categories.lockRestaurant(restaurantId))) throw restaurantNotFound();
  }

  private async rules(restaurantId: string): Promise<MenuRules> {
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw restaurantNotFound();
    return { defaultLocale: restaurant.defaultLocale, baseCurrency: restaurant.baseCurrency };
  }

  private async checkCategory(restaurantId: string, categoryId: string): Promise<void> {
    if (!(await this.categories.find(restaurantId, categoryId))) {
      throw invalid('categoryId', 'Choose a category of this restaurant');
    }
  }

  private async checkStation(restaurantId: string, stationId: string | null | undefined) {
    if (stationId && !(await this.stations.exists(restaurantId, stationId))) {
      throw invalid('kitchenStationId', 'Unknown kitchen station');
    }
  }

  /** Every group must be a live group of the restaurant. */
  private async checkGroups(restaurantId: string, groupIds: readonly string[]): Promise<void> {
    const live = await this.groups.liveIds(restaurantId, groupIds);
    groupIds.forEach((groupId, index) => {
      if (!live.has(groupId)) {
        throw invalid(`modifierGroupIds.${String(index)}`, 'Unknown group of options');
      }
    });
  }

  /** Each `id` in a list of ingredients must be one of the dish's ingredients. */
  private checkIngredientIds(
    current: MenuItemRow,
    ingredients: readonly { id?: string | undefined }[],
  ): void {
    const known = new Set(current.ingredients.map((ingredient) => ingredient.id));
    ingredients.forEach((ingredient, index) => {
      if (ingredient.id && !known.has(ingredient.id)) {
        throw invalid(`ingredients.${String(index)}.id`, 'This ingredient is not one of the dish');
      }
    });
  }

  async views(rows: readonly MenuItemRow[]): Promise<MenuItemView[]> {
    const images = await this.images.views(rows.map((row) => row.imageAssetId));
    return rows.map((row) => toMenuItemView(row, images));
  }

  private async view(restaurantId: string, itemId: string): Promise<MenuItemView> {
    const row = await this.items.find(restaurantId, itemId);
    if (!row) throw itemNotFound();
    const [view] = await this.views([row]);
    if (!view) throw itemNotFound();
    return view;
  }

  async get(actor: MemberActor, restaurantId: string, itemId: string): Promise<MenuItemView> {
    assertCan(actor, 'menu.read');
    return this.view(restaurantId, itemId);
  }

  /**
   * A new dish at the end of its category with its sizes, ingredients and groups, if any, and 14
   * allergens `unknown` and unconfirmed (ALLERGEN_SAFETY §3.1).
   */
  async create(
    actor: MemberActor,
    restaurantId: string,
    input: CreateMenuItemInput,
  ): Promise<MenuItemView> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    const rules = await this.rules(restaurantId);
    const variants = input.variants ?? [];
    const ingredients = input.ingredients ?? [];
    const groupIds = input.modifierGroupIds ?? [];
    const dish = {
      categoryId: input.categoryId,
      name: input.name,
      description: input.description ?? null,
      basePriceMinor: input.basePriceMinor ?? 0,
      imageAssetId: input.imageAssetId ?? null,
      isAvailable: input.isAvailable ?? true,
      isVisible: input.isVisible ?? true,
      availabilitySchedule: input.availabilitySchedule ?? null,
      spiceLevel: input.spiceLevel ?? null,
      calories: input.calories ?? null,
      prepMinutes: input.prepMinutes ?? null,
      dietTags: input.dietTags ?? [],
      itemTags: input.itemTags ?? [],
      kitchenStationId: input.kitchenStationId ?? null,
    };
    assertNoIssues([
      ...defaultLanguageNameIssues(dish.name, rules.defaultLocale),
      ...dishVariantIssues(variants, rules.defaultLocale),
      ...dishPriceIssues({ ...dish, variants }, rules.baseCurrency),
      ...ingredientIssues(ingredients, rules.defaultLocale),
    ]);
    await this.checkCategory(restaurantId, dish.categoryId);
    await this.checkStation(restaurantId, dish.kitchenStationId);
    await this.checkGroups(restaurantId, groupIds);
    if (dish.imageAssetId) await this.images.assertAttachable(dish.imageAssetId, 'imageAssetId');

    const itemId = await this.items.create(restaurantId, dish);
    await this.allergens.createUnknownRows(restaurantId, itemId);
    if (variants.length > 0) await this.items.replaceVariants(restaurantId, itemId, variants);
    if (ingredients.length > 0) {
      await this.items.replaceIngredients(restaurantId, itemId, ingredients);
    }
    if (groupIds.length > 0) {
      await this.items.replaceModifierGroups(restaurantId, itemId, groupIds);
    }
    const view = await this.view(restaurantId, itemId);
    await this.audit.record(
      { action: 'menu.item.create', entityType: 'menu_item', entityId: itemId, after: view },
      { restaurantId },
    );
    return view;
  }

  /**
   * Changes the given fields, and the sizes, ingredients and groups when given, in one save; the
   * audit entry holds each changed field before and after. A new category puts the dish at its
   * end. A new description, new ingredients or other groups clear the allergen confirmation.
   */
  async update(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    patch: UpdateMenuItemInput,
  ): Promise<MenuItemView> {
    assertCan(actor, 'menu.edit');
    const current = await this.items.find(restaurantId, itemId);
    if (!current) throw itemNotFound();
    const [before] = await this.views([current]);
    if (!before) throw itemNotFound();
    const {
      variants: nextVariants,
      ingredients: nextIngredients,
      modifierGroupIds: nextGroupIds,
      ...fields
    } = patch;
    const changes = Object.fromEntries(
      Object.entries(fields).filter(
        ([key, value]) =>
          comparable(key, value) !== comparable(key, before[key as keyof MenuItemView]),
      ),
    ) as MenuItemChanges;
    const keys = Object.keys(changes) as (keyof MenuItemChanges)[];
    const variantsChanged =
      nextVariants !== undefined && variantKey(nextVariants) !== variantKey(current.variants);
    const ingredientsChanged =
      nextIngredients !== undefined &&
      ingredientKey(nextIngredients) !== ingredientKey(current.ingredients);
    const groupsChanged =
      nextGroupIds !== undefined && canonical(nextGroupIds) !== canonical(current.modifierGroupIds);
    const listsChanged = variantsChanged || ingredientsChanged || groupsChanged;
    if (keys.length === 0 && !listsChanged) return before;

    const rules = await this.rules(restaurantId);
    const issues: MenuRuleIssue[] = [];
    if (changes.name) issues.push(...defaultLanguageNameIssues(changes.name, rules.defaultLocale));
    if (variantsChanged) {
      this.checkVariantIds(current, nextVariants);
      issues.push(...dishVariantIssues(nextVariants, rules.defaultLocale));
    }
    if (ingredientsChanged) {
      this.checkIngredientIds(current, nextIngredients);
      issues.push(...ingredientIssues(nextIngredients, rules.defaultLocale));
    }
    // The price rule holds for the dish as it will be, sizes and tags included.
    if (changes.basePriceMinor !== undefined || changes.itemTags || variantsChanged) {
      issues.push(
        ...dishPriceIssues(
          {
            basePriceMinor: changes.basePriceMinor ?? current.basePriceMinor,
            itemTags: changes.itemTags ?? current.itemTags,
            variants: variantsChanged ? nextVariants : current.variants,
          },
          rules.baseCurrency,
        ),
      );
    }
    assertNoIssues(issues);
    // Positions and lists are written under the restaurant's lock, as groups of options are.
    if (changes.categoryId || listsChanged) await this.lockFor(restaurantId);
    if (changes.categoryId) await this.checkCategory(restaurantId, changes.categoryId);
    if (groupsChanged) await this.checkGroups(restaurantId, nextGroupIds);
    await this.checkStation(restaurantId, changes.kitchenStationId);
    if (changes.imageAssetId) {
      await this.images.assertAttachable(changes.imageAssetId, 'imageAssetId');
    }

    const bumpContent = listsChanged || keys.some((key) => !KITCHEN_ONLY_FIELDS.has(key));
    if (keys.length > 0) {
      if (!(await this.items.update(restaurantId, itemId, changes, { bumpContent }))) {
        throw itemNotFound();
      }
    } else {
      await this.items.bumpContent(restaurantId, itemId);
    }
    if (variantsChanged) await this.items.replaceVariants(restaurantId, itemId, nextVariants);
    if (ingredientsChanged) {
      await this.items.replaceIngredients(restaurantId, itemId, nextIngredients);
    }
    if (groupsChanged) await this.items.replaceModifierGroups(restaurantId, itemId, nextGroupIds);
    await this.items.mark(restaurantId, itemId, {
      ...(changes.name
        ? marksAfterEdit(current.translationMeta, 'name', [current.name], [changes.name])
        : {}),
      ...(changes.description === undefined
        ? {}
        : marksAfterEdit(
            current.translationMeta,
            'description',
            [current.description],
            [changes.description],
          )),
      ...(variantsChanged ? listMarks(current, 'variants', nextVariants) : {}),
      ...(ingredientsChanged ? listMarks(current, 'ingredients', nextIngredients) : {}),
    });
    const invalidated =
      changes.description !== undefined || ingredientsChanged || groupsChanged
        ? (await this.allergens.reconcile([itemId])).includes(itemId)
        : false;
    const after = await this.view(restaurantId, itemId);
    const audited: string[] = [
      ...keys,
      ...(changes.categoryId ? ['position'] : []),
      ...(variantsChanged ? ['variants'] : []),
      ...(ingredientsChanged ? ['ingredients'] : []),
      ...(groupsChanged ? ['modifierGroupIds'] : []),
      ...(invalidated ? ['allergensConfirmedAt', 'allergensNeedReview'] : []),
    ];
    await this.audit.record(
      {
        action: 'menu.item.update',
        entityType: 'menu_item',
        entityId: itemId,
        before: pick(before, audited),
        after: pick(after, audited),
      },
      { restaurantId },
    );
    if (changes.isAvailable !== undefined) {
      await this.availability.changed(restaurantId, {
        itemIds: [itemId],
        optionIds: [],
        available: changes.isAvailable,
      });
    }
    return after;
  }

  /** Each `id` in a list of sizes must be one of the dish's live sizes. */
  private checkVariantIds(
    current: MenuItemRow,
    variants: readonly { id?: string | undefined }[],
  ): void {
    const known = new Set(current.variants.map((variant) => variant.id));
    variants.forEach((variant, index) => {
      if (variant.id && !known.has(variant.id)) {
        throw invalid(`variants.${String(index)}.id`, 'This size is not one of the dish');
      }
    });
  }

  /** Soft delete: orders that name the dish keep it. */
  async delete(actor: MemberActor, restaurantId: string, itemId: string): Promise<void> {
    assertCan(actor, 'menu.edit');
    const current = await this.items.find(restaurantId, itemId);
    if (!current) throw itemNotFound();
    const [before] = await this.views([current]);
    if (!(await this.items.softDelete(restaurantId, itemId))) throw itemNotFound();
    await this.audit.record(
      {
        action: 'menu.item.delete',
        entityType: 'menu_item',
        entityId: itemId,
        before: before ?? null,
      },
      { restaurantId },
    );
  }

  /**
   * Puts every live dish of the category in the given order. A list that is not exactly those
   * dishes answers `409 ORDER_OUT_OF_DATE`, so nobody reorders a list they did not see.
   */
  async reorder(
    actor: MemberActor,
    restaurantId: string,
    categoryId: string,
    input: ReorderMenuItemsInput,
  ): Promise<MenuItemList> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    if (!(await this.categories.find(restaurantId, categoryId))) throw categoryNotFound();
    const currentIds = await this.items.idsInCategory(restaurantId, categoryId);
    const known = new Set(currentIds);
    if (input.ids.length !== currentIds.length || !input.ids.every((id) => known.has(id))) {
      throw new DomainError('ORDER_OUT_OF_DATE');
    }
    const moved = await this.items.reorder(restaurantId, categoryId, input.ids);
    if (moved > 0) {
      await this.audit.record(
        {
          action: 'menu.item.reorder',
          entityType: 'menu_category',
          entityId: categoryId,
          before: { ids: currentIds },
          after: { ids: input.ids },
        },
        { restaurantId },
      );
    }
    return {
      items: await this.views(await this.items.findMany(restaurantId, input.ids)),
    };
  }

  /**
   * Replaces the dish's sizes. Each `id` must be one of its sizes; the prices follow the same
   * rule as a single price.
   */
  async replaceVariants(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    input: ReplaceMenuItemVariantsInput,
  ): Promise<MenuItemView> {
    assertCan(actor, 'menu.edit');
    // Two editors saving one dish's sizes at once would otherwise interleave their writes.
    await this.lockFor(restaurantId);
    const current = await this.items.find(restaurantId, itemId);
    if (!current) throw itemNotFound();
    const [before] = await this.views([current]);
    if (!before) throw itemNotFound();
    if (variantKey(input.variants) === variantKey(current.variants)) return before;

    this.checkVariantIds(current, input.variants);
    const rules = await this.rules(restaurantId);
    assertNoIssues([
      ...dishVariantIssues(input.variants, rules.defaultLocale),
      ...dishPriceIssues(
        {
          basePriceMinor: current.basePriceMinor,
          itemTags: current.itemTags,
          variants: input.variants,
        },
        rules.baseCurrency,
      ),
    ]);

    await this.items.replaceVariants(restaurantId, itemId, input.variants);
    await this.items.mark(restaurantId, itemId, listMarks(current, 'variants', input.variants));
    await this.items.bumpContent(restaurantId, itemId);
    const after = await this.view(restaurantId, itemId);
    await this.audit.record(
      {
        action: 'menu.item.variants',
        entityType: 'menu_item',
        entityId: itemId,
        before: pick(before, ['variants']),
        after: pick(after, ['variants']),
      },
      { restaurantId },
    );
    return after;
  }

  /** Replaces the dish's ingredients, as `update` does with `ingredients`. */
  async replaceIngredients(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    input: ReplaceMenuItemIngredientsInput,
  ): Promise<MenuItemView> {
    return this.update(actor, restaurantId, itemId, { ingredients: input.ingredients });
  }

  /** Puts exactly these groups on the dish, in order, as `update` does with `modifierGroupIds`. */
  async replaceModifierGroups(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    input: ReplaceMenuItemModifierGroupsInput,
  ): Promise<MenuItemView> {
    return this.update(actor, restaurantId, itemId, { modifierGroupIds: input.groupIds });
  }

  /**
   * One action on several dishes, all of this restaurant's. Each dish that changes gets its own
   * audit entry, so a dish's history is complete; one already in the asked state is left as is.
   */
  async bulk(
    actor: MemberActor,
    restaurantId: string,
    input: BulkMenuItemsInput,
  ): Promise<MenuItemList> {
    assertCan(actor, 'menu.edit');
    if (input.action === 'move') await this.lockFor(restaurantId);
    const before = new Map(
      (await this.items.findMany(restaurantId, input.ids)).map((row) => [row.id, row]),
    );
    input.ids.forEach((id, index) => {
      if (!before.has(id)) throw invalid(`ids.${String(index)}`, 'Dish not found');
    });

    let changed: string[];
    // Availability keeps its own action, so a dish's 86 history reads the same either way.
    let action = 'menu.item.update';
    let fields: (keyof MenuItemRow)[];
    switch (input.action) {
      case 'hide':
      case 'show':
        fields = ['isVisible'];
        changed = await this.items.setFlag(
          restaurantId,
          input.ids,
          'isVisible',
          input.action === 'show',
        );
        break;
      case '86':
      case 'un86':
        action = 'menu.item.availability';
        fields = ['isAvailable'];
        changed = await this.items.setFlag(
          restaurantId,
          input.ids,
          'isAvailable',
          input.action === 'un86',
        );
        break;
      case 'move': {
        const categoryId = input.categoryId;
        if (!categoryId) throw invalid('categoryId', 'Choose a category of this restaurant');
        await this.checkCategory(restaurantId, categoryId);
        fields = ['categoryId', 'position'];
        changed = await this.items.moveTo(restaurantId, input.ids, categoryId);
        break;
      }
    }

    const rows = await this.items.findMany(restaurantId, input.ids);
    const after = new Map(rows.map((row) => [row.id, row]));
    const slice = (row: MenuItemRow | undefined) =>
      row ? Object.fromEntries(fields.map((field) => [field, row[field]])) : null;
    for (const id of changed) {
      await this.audit.record(
        {
          action,
          entityType: 'menu_item',
          entityId: id,
          before: slice(before.get(id)),
          after: slice(after.get(id)),
        },
        { restaurantId },
      );
    }
    if (input.action === '86' || input.action === 'un86') {
      await this.availability.changed(restaurantId, {
        itemIds: changed,
        optionIds: [],
        available: input.action === 'un86',
      });
    }
    return { items: await this.views(rows) };
  }

  /** The "86" switch for one dish; staff may use it too (`menu.availability`). */
  async setAvailability(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    input: MenuItemAvailabilityInput,
  ): Promise<MenuItemView> {
    assertCan(actor, 'menu.availability');
    const current = await this.items.find(restaurantId, itemId);
    if (!current) throw itemNotFound();
    if (current.isAvailable === input.isAvailable) {
      const [view] = await this.views([current]);
      if (view) return view;
    }
    await this.items.setFlag(restaurantId, [itemId], 'isAvailable', input.isAvailable);
    await this.audit.record(
      {
        action: 'menu.item.availability',
        entityType: 'menu_item',
        entityId: itemId,
        before: { isAvailable: current.isAvailable },
        after: { isAvailable: input.isAvailable },
      },
      { restaurantId },
    );
    await this.availability.changed(restaurantId, {
      itemIds: [itemId],
      optionIds: [],
      available: input.isAvailable,
    });
    return this.view(restaurantId, itemId);
  }
}
