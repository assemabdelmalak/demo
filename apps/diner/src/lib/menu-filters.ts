import {
  ALLERGEN_CODES,
  type AllergenCode,
  allergenName,
  formatMoney,
  type MenuSnapshotContent,
} from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import {
  type FilterDiet,
  type MenuFilters,
  offeredDiets,
  parseMenuFilters,
  priceSliderRange,
} from '@radd/shared/search';

import { type SearchDish } from './menu-search';

/**
 * What the menu's filter chips offer (UX §6.2, ADR-054, P3-T05.b), worked out on the server so
 * the phone carries words, not the money and allergen tables: the diets some dish fits, the 14
 * allergens by name, and the price slider's positions with their labels in the base currency.
 */
export interface MenuFilterOptions {
  diets: FilterDiet[];
  allergens: { code: AllergenCode; name: string }[];
  /** Null when every dish costs the same. `labels` has one entry per position. */
  price: { min: number; max: number; step: number; labels: Record<number, string> } | null;
}

/** The smallest slider step: 50 cents, or the restaurant's LBP rounding (ADR-051). */
function priceFloor(currency: MenuSnapshotContent['restaurant']['currency']): number {
  return currency.base === 'USD' ? 50 : Math.max(1, currency.rounding.step);
}

export function menuFilterOptions(
  snapshot: MenuSnapshotContent,
  dishes: readonly SearchDish[],
  locale: UiLocale,
): MenuFilterOptions {
  const { currency } = snapshot.restaurant;
  const range = priceSliderRange(
    dishes.map((dish) => dish.filter.fromPrice),
    priceFloor(currency),
  );
  const labels: Record<number, string> = {};
  if (range) {
    for (let value = range.min; value <= range.max; value += range.step) {
      labels[value] = formatMoney(value, currency.base, locale);
    }
  }
  return {
    diets: offeredDiets(dishes.map((dish) => dish.filter)),
    allergens: ALLERGEN_CODES.map((code) => ({ code, name: allergenName(code, locale) })),
    price: range ? { ...range, labels } : null,
  };
}

/**
 * The filters in the address (`?diet=…&avoid=…&max=…&spice=…`, sent by the form with no
 * JavaScript). A price limit at or above the slider's top is no limit: a form sent with no
 * JavaScript always carries the slider's value.
 */
export function initialMenuFilters(
  params: Record<string, string | string[] | undefined>,
  options: MenuFilterOptions,
): MenuFilters {
  const filters = parseMenuFilters(params);
  const top = options.price?.max ?? null;
  return {
    ...filters,
    maxPrice:
      top === null || filters.maxPrice === null || filters.maxPrice >= top
        ? null
        : filters.maxPrice,
  };
}
