import { Injectable } from '@nestjs/common';

import {
  MenuAllergensRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  type ModifierGroupChanges,
  type ModifierGroupRow,
  ModifierGroupsRepository,
  type ModifierOptionRow,
  RestaurantsRepository,
} from '@radd/db';
import {
  type AllergenCode,
  assertCan,
  type ConfirmModifierOptionAllergensInput,
  type CreateModifierGroupInput,
  DomainError,
  marksAfterEdit,
  type MemberActor,
  type MenuRuleIssue,
  type ModifierOptionAvailabilityInput,
  modifierGroupIssues,
  type ModifierGroupList,
  type ModifierGroupView,
  type UpdateModifierGroupInput,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { LiveAvailability } from '../availability/live-availability';
import { canonical, toModifierGroupView } from './menu-views';

const restaurantNotFound = () => new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
const groupNotFound = () => new DomainError('NOT_FOUND', { detail: 'Group of options not found' });
const optionNotFound = () => new DomainError('NOT_FOUND', { detail: 'Option not found' });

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

/** The same allergens, in any order. */
function sameAllergens(a: readonly AllergenCode[], b: readonly AllergenCode[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((code) => set.has(code));
}

interface OptionLike {
  id?: string | undefined;
  name: unknown;
  priceDeltaMinor: number;
  isDefault: boolean;
  isAvailable: boolean;
  addsAllergens: readonly AllergenCode[];
}

/** The options as a request names them, to tell an unchanged save from a real one. */
function optionKey(options: readonly OptionLike[]): string {
  return canonical(
    options.map(({ id, name, priceDeltaMinor, isDefault, isAvailable, addsAllergens }) => ({
      id: id ?? null,
      name,
      priceDeltaMinor,
      isDefault,
      isAvailable,
      addsAllergens: [...addsAllergens].sort(),
    })),
  );
}

function pick(view: ModifierGroupView, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, view[key as keyof ModifierGroupView]]));
}

/**
 * Groups of options and their options (P2-T05, ADR-038). A group belongs to the restaurant and
 * any of its dishes can use it. Every write takes the restaurant's lock first, so a confirmation
 * never vouches for allergens another save is changing, and runs in the request's tenant
 * transaction with its audit entries. Changing what a group's options add to a dish's allergens
 * (or deleting the group) asks for those dishes' allergens to be confirmed again
 * (ALLERGEN_SAFETY §3.5): `reconcile` decides, with the same fingerprint as every other change.
 * A save that changes nothing writes and audits nothing.
 */
@Injectable()
export class ModifierGroupsService {
  constructor(
    private readonly groups: ModifierGroupsRepository,
    private readonly items: MenuItemsRepository,
    private readonly allergens: MenuAllergensRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly restaurants: RestaurantsRepository,
    private readonly audit: AuditService,
    private readonly availability: LiveAvailability,
  ) {}

  private async lockFor(restaurantId: string): Promise<void> {
    if (!(await this.categories.lockRestaurant(restaurantId))) throw restaurantNotFound();
  }

  private async rules(restaurantId: string) {
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw restaurantNotFound();
    return { defaultLocale: restaurant.defaultLocale, baseCurrency: restaurant.baseCurrency };
  }

  private async view(restaurantId: string, groupId: string): Promise<ModifierGroupView> {
    const row = await this.groups.find(restaurantId, groupId);
    if (!row) throw groupNotFound();
    return toModifierGroupView(row);
  }

  async list(actor: MemberActor, restaurantId: string): Promise<ModifierGroupList> {
    assertCan(actor, 'menu.read');
    return { items: (await this.groups.list(restaurantId)).map(toModifierGroupView) };
  }

  /**
   * Each dish whose confirmation a change cleared gets its own audit entry, so a dish's history
   * says when and why it needs review.
   */
  private async recordInvalidations(
    restaurantId: string,
    confirmedBefore: ReadonlyMap<string, Date | null>,
    invalidated: readonly string[],
    cause: { groupId: string },
  ): Promise<void> {
    for (const itemId of invalidated) {
      await this.audit.record(
        {
          action: 'menu.item.allergens_invalidated',
          entityType: 'menu_item',
          entityId: itemId,
          before: {
            allergensConfirmedAt: confirmedBefore.get(itemId)?.toISOString() ?? null,
            allergensNeedReview: false,
          },
          after: { allergensConfirmedAt: null, allergensNeedReview: true, ...cause },
        },
        { restaurantId },
      );
    }
  }

  /** When each dish's allergens were confirmed, before a change that may clear them. */
  private async confirmations(
    restaurantId: string,
    itemIds: readonly string[],
  ): Promise<Map<string, Date | null>> {
    const rows = await this.items.findMany(restaurantId, itemIds);
    return new Map(rows.map((row) => [row.id, row.allergensConfirmedAt]));
  }

  /** Adding allergens to an option, or taking them off, is allergen editing. */
  private assertMayEditAllergens(
    actor: MemberActor,
    current: readonly ModifierOptionRow[],
    next: readonly { id?: string | undefined; addsAllergens: readonly AllergenCode[] }[],
  ): void {
    const before = new Map(current.map((option) => [option.id, option.addsAllergens]));
    const changes =
      next.some((option) => {
        const was = option.id ? before.get(option.id) : undefined;
        return was ? !sameAllergens(was, option.addsAllergens) : option.addsAllergens.length > 0;
      }) ||
      current.some(
        (option) => option.addsAllergens.length > 0 && !next.some((kept) => kept.id === option.id),
      );
    if (changes) assertCan(actor, 'allergens.edit');
  }

  /**
   * A new group at the end of the restaurant's list, with its options in order, each with its
   * allergen impact unconfirmed.
   */
  async create(
    actor: MemberActor,
    restaurantId: string,
    input: CreateModifierGroupInput,
  ): Promise<ModifierGroupView> {
    assertCan(actor, 'menu.edit');
    this.assertMayEditAllergens(actor, [], input.options);
    await this.lockFor(restaurantId);
    const rules = await this.rules(restaurantId);
    const group = {
      name: input.name,
      minSelect: input.minSelect ?? 0,
      maxSelect: input.maxSelect ?? 1,
    };
    assertNoIssues(
      modifierGroupIssues(
        { ...group, options: input.options },
        rules.defaultLocale,
        rules.baseCurrency,
      ),
    );
    const groupId = await this.groups.create(restaurantId, group);
    await this.groups.replaceOptions(restaurantId, groupId, input.options);
    const view = await this.view(restaurantId, groupId);
    await this.audit.record(
      {
        action: 'menu.modifier_group.create',
        entityType: 'modifier_group',
        entityId: groupId,
        after: view,
      },
      { restaurantId },
    );
    return view;
  }

  /**
   * Changes the given fields, and the options when `options` is given, in one save; the rules
   * are checked on the group as it will be. Every dish the group is on counts it as a change
   * diners see, and loses its allergen confirmation when the options' allergens changed.
   */
  async update(
    actor: MemberActor,
    restaurantId: string,
    groupId: string,
    patch: UpdateModifierGroupInput,
  ): Promise<ModifierGroupView> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    const current = await this.groups.find(restaurantId, groupId);
    if (!current) throw groupNotFound();
    const before = toModifierGroupView(current);
    const { options: nextOptions, ...fields } = patch;
    const changes = Object.fromEntries(
      Object.entries(fields).filter(
        ([key, value]) => canonical(value) !== canonical(current[key as keyof ModifierGroupRow]),
      ),
    ) as ModifierGroupChanges;
    const keys = Object.keys(changes) as (keyof ModifierGroupChanges)[];
    const optionsChanged =
      nextOptions !== undefined && optionKey(nextOptions) !== optionKey(current.options);
    if (keys.length === 0 && !optionsChanged) return before;

    if (optionsChanged) {
      const known = new Set(current.options.map((option) => option.id));
      nextOptions.forEach((option, index) => {
        if (option.id && !known.has(option.id)) {
          throw invalid(`options.${String(index)}.id`, 'This option is not one of the group');
        }
      });
      this.assertMayEditAllergens(actor, current.options, nextOptions);
    }
    const rules = await this.rules(restaurantId);
    assertNoIssues(
      modifierGroupIssues(
        {
          name: changes.name ?? current.name,
          minSelect: changes.minSelect ?? current.minSelect,
          maxSelect: changes.maxSelect ?? current.maxSelect,
          options: optionsChanged ? nextOptions : current.options,
        },
        rules.defaultLocale,
        rules.baseCurrency,
      ),
    );

    const itemIds = await this.groups.itemIds(restaurantId, groupId);
    const confirmedBefore = optionsChanged
      ? await this.confirmations(restaurantId, itemIds)
      : new Map<string, Date | null>();
    if (keys.length > 0 && !(await this.groups.update(restaurantId, groupId, changes))) {
      throw groupNotFound();
    }
    if (optionsChanged) {
      await this.groups.replaceOptions(restaurantId, groupId, nextOptions);
      if (keys.length === 0) await this.groups.touch(restaurantId, groupId);
    }
    await this.groups.mark(restaurantId, groupId, {
      ...(changes.name
        ? marksAfterEdit(current.translationMeta, 'name', [current.name], [changes.name])
        : {}),
      ...(optionsChanged
        ? marksAfterEdit(
            current.translationMeta,
            'options',
            current.options.map(({ name }) => name),
            nextOptions.map(({ name }) => name),
          )
        : {}),
    });
    await this.items.bumpContent(restaurantId, itemIds);
    const invalidated = optionsChanged ? await this.allergens.reconcile(itemIds) : [];

    const after = await this.view(restaurantId, groupId);
    const audited = [...keys, ...(optionsChanged ? ['options'] : [])];
    await this.audit.record(
      {
        action: 'menu.modifier_group.update',
        entityType: 'modifier_group',
        entityId: groupId,
        before: pick(before, audited),
        after: pick(after, audited),
      },
      { restaurantId },
    );
    await this.recordInvalidations(restaurantId, confirmedBefore, invalidated, { groupId });
    if (optionsChanged) await this.announceAvailability(restaurantId, current.options, after);
    return after;
  }

  /**
   * Kept options switched off or back on by a group save reach diners at once, like the option
   * switch. A new option is not published yet, so it needs no event.
   */
  private async announceAvailability(
    restaurantId: string,
    before: readonly ModifierOptionRow[],
    after: ModifierGroupView,
  ): Promise<void> {
    const was = new Map(before.map((option) => [option.id, option.isAvailable]));
    const flipped = (available: boolean) =>
      after.options
        .filter((option) => option.isAvailable === available && was.get(option.id) === !available)
        .map((option) => option.id);
    for (const available of [false, true]) {
      await this.availability.changed(restaurantId, {
        itemIds: [],
        optionIds: flipped(available),
        available,
      });
    }
  }

  /**
   * The "86" switch for one option, e.g. halloumi has run out (ADR-042). Staff may use it, like
   * the dish switch. Setting the state it already has changes nothing.
   */
  async setOptionAvailability(
    actor: MemberActor,
    restaurantId: string,
    optionId: string,
    input: ModifierOptionAvailabilityInput,
  ): Promise<ModifierGroupView> {
    assertCan(actor, 'menu.availability');
    const option = await this.groups.findOption(restaurantId, optionId);
    if (!option) throw optionNotFound();
    if (!(await this.groups.setOptionAvailability(restaurantId, optionId, input.isAvailable))) {
      return this.view(restaurantId, option.groupId);
    }
    await this.audit.record(
      {
        action: 'menu.modifier_option.availability',
        entityType: 'modifier_option',
        entityId: optionId,
        before: { isAvailable: option.isAvailable },
        after: { isAvailable: input.isAvailable },
      },
      { restaurantId },
    );
    await this.availability.changed(restaurantId, {
      itemIds: [],
      optionIds: [optionId],
      available: input.isAvailable,
    });
    return this.view(restaurantId, option.groupId);
  }

  /**
   * Soft delete: orders that name the group's options keep them. The group leaves every dish it
   * was on, and those dishes' allergens need confirming again.
   */
  async delete(actor: MemberActor, restaurantId: string, groupId: string): Promise<void> {
    assertCan(actor, 'menu.edit');
    await this.lockFor(restaurantId);
    const current = await this.groups.find(restaurantId, groupId);
    if (!current) throw groupNotFound();
    const itemIds = await this.groups.itemIds(restaurantId, groupId);
    const confirmedBefore = await this.confirmations(restaurantId, itemIds);
    if (!(await this.groups.softDelete(restaurantId, groupId))) throw groupNotFound();
    await this.items.bumpContent(restaurantId, itemIds);
    const invalidated = await this.allergens.reconcile(itemIds);
    await this.audit.record(
      {
        action: 'menu.modifier_group.delete',
        entityType: 'modifier_group',
        entityId: groupId,
        before: { ...toModifierGroupView(current), itemIds },
      },
      { restaurantId },
    );
    await this.recordInvalidations(restaurantId, confirmedBefore, invalidated, { groupId });
  }

  /**
   * The owner vouches for what the option adds to a dish's allergens, an empty list included
   * (ALLERGEN_SAFETY §3.7). `addsAllergens` must be the option's list as it stands; otherwise
   * `409 ALLERGENS_OUT_OF_DATE`. Confirming an option already confirmed changes nothing.
   */
  async confirmOptionAllergens(
    actor: MemberActor,
    restaurantId: string,
    optionId: string,
    input: ConfirmModifierOptionAllergensInput,
  ): Promise<ModifierGroupView> {
    assertCan(actor, 'allergens.confirm');
    // Under the lock no other save can change the list between this check and the confirmation.
    await this.lockFor(restaurantId);
    const option = await this.groups.findOption(restaurantId, optionId);
    if (!option) throw optionNotFound();
    if (!sameAllergens(option.addsAllergens, input.addsAllergens)) {
      throw new DomainError('ALLERGENS_OUT_OF_DATE', {
        detail: 'The option adds other allergens now; check them again',
      });
    }
    if (option.addsAllergensConfirmedAt) return this.view(restaurantId, option.groupId);

    await this.groups.confirmOptionAllergens(restaurantId, optionId);
    // Diners see whether an option's impact is confirmed, so its dishes count it as a change.
    await this.items.bumpContent(
      restaurantId,
      await this.groups.itemIds(restaurantId, option.groupId),
    );
    const view = await this.view(restaurantId, option.groupId);
    const confirmed = view.options.find((entry) => entry.id === optionId);
    await this.audit.record(
      {
        action: 'menu.modifier_option.confirm_allergens',
        entityType: 'modifier_option',
        entityId: optionId,
        before: { addsAllergens: option.addsAllergens, addsAllergensConfirmedAt: null },
        after: {
          addsAllergens: option.addsAllergens,
          addsAllergensConfirmedAt: confirmed?.addsAllergensConfirmedAt ?? null,
        },
      },
      { restaurantId },
    );
    return view;
  }
}
