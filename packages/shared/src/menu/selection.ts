import { sumMinor } from '../money/money.js';
import { type MenuSnapshotContent } from './snapshot.js';

/**
 * A diner's choices on one dish (P3-T04.a, ADR-052): its size, when it has sizes, and the options
 * of its groups. One set of pure rules serves the dish sheet, which shows the price as the diner
 * chooses, and P4's `POST /sessions/{sid}/items`, which refuses a line that breaks them
 * (GROUP_ORDERING §5.1). Amounts are integers in minor units (CLAUDE §3.2).
 */

export interface SelectableOption {
  id: string;
  /** The extra price, never below 0 (ADR-038). */
  delta: number;
  default: boolean;
}

export interface SelectableGroup {
  id: string;
  /** The fewest options a diner must choose; 0 makes the group optional. */
  min: number;
  /** The most a diner may choose; at least 1. */
  max: number;
  options: readonly SelectableOption[];
}

export interface SelectableDish {
  /** The price when the dish has no sizes. */
  price: number;
  variants: readonly { id: string; price: number; default: boolean }[];
  /** In the order diners see them. */
  groups: readonly SelectableGroup[];
}

export interface DishSelection {
  /** The chosen size; null for a dish with no sizes. */
  variantId: string | null;
  optionIds: readonly string[];
}

/** Why a selection cannot be ordered as it is. `groupId` says where to show it. */
export type OptionSelectionIssue =
  /** The dish has sizes and none is chosen. */
  | { code: 'variant_required' }
  /** A size the dish does not have (or any size, for a dish with none). */
  | { code: 'unknown_variant'; variantId: string }
  /** An option of no group on this dish. */
  | { code: 'unknown_option'; optionId: string }
  /** The same option twice. */
  | { code: 'duplicate_option'; optionId: string }
  /** An option the kitchen switched off ("86") for now. */
  | { code: 'option_unavailable'; groupId: string; optionId: string }
  /** Fewer options than the group needs. */
  | { code: 'too_few'; groupId: string; min: number }
  /** More options than the group allows. */
  | { code: 'too_many'; groupId: string; max: number };

const NONE: ReadonlySet<string> = new Set();

/**
 * One published dish with its groups, ready for the rules below; null when the menu has no such
 * dish. A group the dish names but the menu lacks is left out (the snapshot builder never
 * writes one).
 */
export function selectableDish(
  snapshot: Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>,
  itemId: string,
): SelectableDish | null {
  if (!Object.hasOwn(snapshot.items, itemId)) return null;
  const item = snapshot.items[itemId];
  if (!item) return null;
  return {
    price: item.price,
    variants: item.variants.map(({ id, price, default: isDefault }) => ({
      id,
      price,
      default: isDefault,
    })),
    groups: item.modifierGroupIds.flatMap((groupId) => {
      if (!Object.hasOwn(snapshot.modifierGroups, groupId)) return [];
      const group = snapshot.modifierGroups[groupId];
      if (!group) return [];
      return [
        {
          id: group.id,
          min: group.min,
          max: group.max,
          options: group.options.map(({ id, delta, default: isDefault }) => ({
            id,
            delta,
            default: isDefault,
          })),
        },
      ];
    }),
  };
}

/**
 * Everything wrong with a selection, in a stable order: the size, then options the dish does not
 * have or that come twice, then each group in the order diners see them. Empty when the dish can
 * be ordered with these choices. An option switched off still counts toward its group's limits,
 * so the diner sees one problem (that option) rather than two.
 */
export function validateOptionSelection(
  dish: SelectableDish,
  selection: DishSelection,
  unavailableOptionIds: ReadonlySet<string> = NONE,
): OptionSelectionIssue[] {
  const issues: OptionSelectionIssue[] = [];
  if (selection.variantId === null) {
    if (dish.variants.length > 0) issues.push({ code: 'variant_required' });
  } else if (!dish.variants.some((variant) => variant.id === selection.variantId)) {
    issues.push({ code: 'unknown_variant', variantId: selection.variantId });
  }

  const groupOf = optionGroups(dish);
  const seen = new Set<string>();
  for (const optionId of selection.optionIds) {
    if (!groupOf.has(optionId)) {
      issues.push({ code: 'unknown_option', optionId });
    } else if (seen.has(optionId)) {
      issues.push({ code: 'duplicate_option', optionId });
    }
    seen.add(optionId);
  }

  for (const group of dish.groups) {
    const chosen = group.options.filter((option) => seen.has(option.id));
    for (const option of chosen) {
      if (unavailableOptionIds.has(option.id)) {
        issues.push({ code: 'option_unavailable', groupId: group.id, optionId: option.id });
      }
    }
    if (chosen.length < group.min) {
      issues.push({ code: 'too_few', groupId: group.id, min: group.min });
    }
    if (chosen.length > group.max) {
      issues.push({ code: 'too_many', groupId: group.id, max: group.max });
    }
  }
  return issues;
}

/**
 * The required groups a diner cannot fill right now, in the order diners see them: groups that
 * need at least one choice (`min` > 0) but have fewer options left than they need, because the
 * kitchen switched the rest off ("86"). A dish with one of these cannot be ordered until an
 * option is back, so the menu shows it as "Not available today", like a dish switched off itself
 * (ADR-052, plan open question 3). The dish sheet and P4's order check share this rule.
 */
export function unfillableRequiredGroups(
  dish: SelectableDish,
  unavailableOptionIds: ReadonlySet<string> = NONE,
): string[] {
  return dish.groups
    .filter(
      (group) =>
        group.min > 0 &&
        group.options.filter((option) => !unavailableOptionIds.has(option.id)).length < group.min,
    )
    .map((group) => group.id);
}

/** Whether a required choice on the dish has run out (`unfillableRequiredGroups` is not empty). */
export function requiredChoiceSoldOut(
  dish: SelectableDish,
  unavailableOptionIds: ReadonlySet<string> = NONE,
): boolean {
  return unfillableRequiredGroups(dish, unavailableOptionIds).length > 0;
}

/** A dish on a menu whose required choice has run out, with the groups that cannot be filled. */
export interface UnmeetableRequiredChoice {
  itemId: string;
  /** In the order diners see them; never empty. */
  groupIds: string[];
}

/**
 * Every dish on a menu that diners cannot order because a required choice has run out (P4-T09.c,
 * ADR-052): `unfillableRequiredGroups` for each dish, in menu order. A dish the kitchen switched
 * off itself is left out, since the owner already knows it cannot be ordered. The console's
 * publish dialog lists these, so an owner who 86'd the last option of a required group sees which
 * dishes now show as "Not available today".
 */
export function unmeetableRequiredChoices(
  snapshot: Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>,
  unavailableOptionIds: ReadonlySet<string> = NONE,
  unavailableItemIds: ReadonlySet<string> = NONE,
): UnmeetableRequiredChoice[] {
  return Object.keys(snapshot.items).flatMap((itemId) => {
    if (unavailableItemIds.has(itemId)) return [];
    const dish = selectableDish(snapshot, itemId);
    if (!dish) return [];
    const groupIds = unfillableRequiredGroups(dish, unavailableOptionIds);
    return groupIds.length > 0 ? [{ itemId, groupIds }] : [];
  });
}

/**
 * What the dish sheet starts with: the default size (else the first), and each group's default
 * options that are available now, never more than the group allows. A group whose default is
 * switched off starts empty, so a required one asks the diner to choose.
 */
export function defaultSelection(
  dish: SelectableDish,
  unavailableOptionIds: ReadonlySet<string> = NONE,
): DishSelection {
  const variant = dish.variants.find((candidate) => candidate.default) ?? dish.variants[0];
  return {
    variantId: variant?.id ?? null,
    optionIds: dish.groups.flatMap((group) =>
      group.options
        .filter((option) => option.default && !unavailableOptionIds.has(option.id))
        .slice(0, group.max)
        .map((option) => option.id),
    ),
  };
}

/**
 * The price of one portion with these choices: the chosen size's price (else the dish's), plus
 * the extra price of each option on the dish, counted once. Options the dish does not have add
 * nothing; `validateOptionSelection` reports them.
 */
export function selectionPrice(dish: SelectableDish, selection: DishSelection): number {
  const variant = dish.variants.find((candidate) => candidate.id === selection.variantId);
  const chosen = new Set(selection.optionIds);
  const deltas = dish.groups.flatMap((group) =>
    group.options.filter((option) => chosen.has(option.id)).map((option) => option.delta),
  );
  return sumMinor([variant?.price ?? dish.price, ...deltas]);
}

/**
 * The selection after the diner ticks or unticks one option. In a group of one (`max` 1) a new
 * choice replaces the old one, as a radio button does; in a larger group the option is added or
 * taken away, and adding past `max` changes nothing (the sheet disables those boxes anyway). An
 * option of no group on the dish changes nothing.
 */
export function toggleOption(
  dish: SelectableDish,
  selection: DishSelection,
  optionId: string,
  checked: boolean,
): DishSelection {
  const group = dish.groups.find((candidate) =>
    candidate.options.some((option) => option.id === optionId),
  );
  if (!group) return selection;
  const inGroup = new Set(group.options.map((option) => option.id));
  const others = selection.optionIds.filter((id) => !inGroup.has(id));
  const current = selection.optionIds.filter((id) => inGroup.has(id) && id !== optionId);
  let next: string[];
  if (!checked) next = current;
  else if (group.max === 1) next = [optionId];
  else if (current.length >= group.max) return selection;
  else next = [...current, optionId];
  // Kept in the group's own order, so two ways of choosing the same options compare equal.
  const ordered = group.options.map((option) => option.id).filter((id) => next.includes(id));
  return { ...selection, optionIds: [...others, ...ordered] };
}

/** How a group's rule reads to diners ("Choose 1", "Up to 2", UX §6.3). */
export type OptionGroupRule =
  /** 0 to 1: one option or none. */
  | { kind: 'optional' }
  /** 0 to n, n ≥ 2. */
  | { kind: 'upTo'; max: number }
  /** Exactly n. */
  | { kind: 'exactly'; count: number }
  /** From min ≥ 1 to max > min. */
  | { kind: 'between'; min: number; max: number };

export function optionGroupRule(group: Pick<SelectableGroup, 'min' | 'max'>): OptionGroupRule {
  const { min, max } = group;
  if (min === max) return { kind: 'exactly', count: max };
  if (min === 0) return max === 1 ? { kind: 'optional' } : { kind: 'upTo', max };
  return { kind: 'between', min, max };
}

function optionGroups(dish: SelectableDish): Map<string, string> {
  const groupOf = new Map<string, string>();
  for (const group of dish.groups) {
    for (const option of group.options) groupOf.set(option.id, group.id);
  }
  return groupOf;
}
