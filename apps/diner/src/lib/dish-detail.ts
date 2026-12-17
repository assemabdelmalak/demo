import {
  type AllergenCode,
  allergenName,
  type CurrencyDisplay,
  formatMoney,
  formatPrice,
  type FormattedPrice,
  type Locale,
  type MenuSnapshotContent,
  type OptionGroupRule,
  optionGroupRule,
  type SelectableDish,
  selectableDish,
} from '@radd/shared';

import { findDish, pickText, type PreviewDish } from './preview';

/**
 * One dish as its sheet and its page show it (UX §6.3, P3-T04.a): the row's facts, the name in the
 * menu's other language, the key ingredients, and the sizes and groups of options a diner can
 * choose from to see the price. Pure, for unit tests; the choosing itself is `DishChoices`.
 */

export interface DishIngredient {
  id: string;
  name: string;
  /** The diner may ask for it to be left out ("can remove"). */
  removable: boolean;
}

export interface DishSize {
  id: string;
  name: string;
  price: FormattedPrice;
}

/**
 * What an option does to the dish's allergens (ALLERGEN_SAFETY §3.7, §4): nothing to say (the
 * owner confirmed it adds none), the allergens it adds (confirmed), or not confirmed, which the
 * sheet says in words ("Allergen impact of this option not confirmed").
 */
export type OptionAllergenImpact =
  | { kind: 'none' }
  | { kind: 'adds'; allergens: { code: AllergenCode; name: string }[] }
  | { kind: 'notConfirmed' };

export interface DishOption {
  id: string;
  name: string;
  /** "+$3.00", or null when the option costs nothing extra. */
  extra: string | null;
  /** Switched off by the kitchen for now ("86"): shown, but cannot be chosen. */
  soldOut: boolean;
  allergens: OptionAllergenImpact;
}

export interface DishGroup {
  id: string;
  name: string;
  rule: OptionGroupRule;
  /** At least one option must be chosen. */
  required: boolean;
  /** The most options a diner may choose. */
  max: number;
  /** One choice (radio buttons, with "None" when optional) or several (check boxes). */
  single: boolean;
  options: DishOption[];
}

export interface DishDetail {
  dish: PreviewDish;
  /** The name in the menu's other language, when it has one that reads differently (UX §5). */
  otherName: string | null;
  ingredients: DishIngredient[];
  sizes: DishSize[];
  groups: DishGroup[];
  /** The rules and prices `DishChoices` works the price out from. */
  selectable: SelectableDish;
  currency: CurrencyDisplay;
}

/**
 * The dish at this version, or null when the menu has none. `soldOutOptionIds` come from the live
 * availability answer, never the snapshot (ADR-042).
 */
export function dishDetail(
  snapshot: MenuSnapshotContent,
  dishId: string,
  locale: Locale,
  lbpRate: number | null,
  soldOutOptionIds: ReadonlySet<string>,
): DishDetail | null {
  const dish = findDish(snapshot, dishId, locale, lbpRate);
  const selectable = selectableDish(snapshot, dishId);
  const item = snapshot.items[dishId];
  if (!dish || !selectable || !item) return null;
  const { restaurant } = snapshot;
  const fallback = restaurant.defaultLocale;
  const text = (value: Parameters<typeof pickText>[0]) => pickText(value, locale, fallback);

  const groups = item.modifierGroupIds.flatMap((groupId) => {
    const group = Object.hasOwn(snapshot.modifierGroups, groupId)
      ? snapshot.modifierGroups[groupId]
      : undefined;
    if (!group) return [];
    return [
      {
        id: group.id,
        name: text(group.name),
        rule: optionGroupRule(group),
        required: group.min > 0,
        max: group.max,
        single: group.max === 1,
        options: group.options.map((option) => ({
          id: option.id,
          name: text(option.name),
          extra:
            option.delta > 0
              ? `+${formatMoney(option.delta, restaurant.currency.base, locale)}`
              : null,
          soldOut: soldOutOptionIds.has(option.id),
          allergens: optionImpact(option, locale),
        })),
      },
    ];
  });

  return {
    dish,
    otherName: otherName(item.name, dish.name, restaurant.locales, locale),
    ingredients: item.ingredients
      .filter((ingredient) => ingredient.key || ingredient.removable)
      .map((ingredient) => ({
        id: ingredient.id,
        name: text(ingredient.name),
        removable: ingredient.removable,
      }))
      .filter((ingredient) => ingredient.name !== ''),
    sizes: item.variants.map((variant) => ({
      id: variant.id,
      name: text(variant.name),
      price: formatPrice(variant.price, restaurant.currency, lbpRate, locale),
    })),
    groups,
    selectable,
    currency: restaurant.currency,
  };
}

/** The first of the menu's other languages whose name reads differently from the one shown. */
function otherName(
  name: MenuSnapshotContent['items'][string]['name'],
  shown: string,
  locales: readonly Locale[],
  locale: Locale,
): string | null {
  for (const other of locales) {
    if (other === locale) continue;
    const value = name[other]?.trim();
    if (value && value !== shown) return value;
  }
  return null;
}

/**
 * An option's allergen impact as diners may see it. Only a confirmed impact is shown as fact; the
 * snapshot already empties `addsAllergens` when it is not confirmed (AS §3.7).
 */
export function optionImpact(
  option: { addsAllergens: readonly AllergenCode[]; addsConfirmed: boolean },
  locale: Locale,
): OptionAllergenImpact {
  if (!option.addsConfirmed) return { kind: 'notConfirmed' };
  if (option.addsAllergens.length === 0) return { kind: 'none' };
  return {
    kind: 'adds',
    allergens: option.addsAllergens.map((code) => ({ code, name: allergenName(code, locale) })),
  };
}
