import {
  ALLERGEN_CODES,
  type AllergenCode,
  type AllergenStatus,
  formatMoney,
  type Locale,
  type LocalizedText,
  type MenuSnapshotContent,
  menuPreviewTokenSchema,
} from '@radd/shared';

/** The four groups a dish's allergens are listed in, in the order ALLERGEN_SAFETY §4 gives. */
export const ALLERGEN_GROUP_ORDER = ['contains', 'may_contain', 'free', 'unknown'] as const;

export type PreviewAllergens =
  /** No standing confirmation: one line, "not confirmed by the restaurant" (AS §4). */
  | { kind: 'never' }
  | {
      kind: 'confirmed';
      confirmedAt: string;
      /** Only the groups that have an allergen, in AS §4 order. */
      groups: { status: AllergenStatus; allergens: AllergenCode[] }[];
      notes: { allergen: AllergenCode; text: string }[];
    };

export interface PreviewDish {
  id: string;
  name: string;
  description: string | null;
  /** One price with no label, or one per size with the size's name. */
  prices: { label: string | null; amount: string }[];
  allergens: PreviewAllergens;
}

export interface PreviewSection {
  id: string;
  name: string;
  description: string | null;
  dishes: PreviewDish[];
}

export interface PreviewMenu {
  restaurantName: string;
  timezone: string;
  sections: PreviewSection[];
}

/** Whether a path segment can be a preview token at all, so a stray URL never reaches the API. */
export function isPreviewToken(value: string): boolean {
  return menuPreviewTokenSchema.safeParse(value).success;
}

/** The reader's language, else the menu's own, else any language the text has. */
export function pickText(
  text: LocalizedText | null | undefined,
  locale: Locale,
  defaultLocale: Locale,
): string {
  if (!text) return '';
  return (
    text[locale]?.trim() ||
    text[defaultLocale]?.trim() ||
    Object.values(text)
      .find((value) => !!value.trim())
      ?.trim() ||
    ''
  );
}

function previewAllergens(
  allergens: MenuSnapshotContent['items'][string]['allergens'],
  locale: Locale,
  defaultLocale: Locale,
): PreviewAllergens {
  // The snapshot publishes the owner's statuses only under a standing confirmation; anything
  // else is all `unknown` with no date, which diners read as never confirmed (AS §4).
  if (allergens.confirmedAt === null) return { kind: 'never' };
  const groups = ALLERGEN_GROUP_ORDER.map((status) => ({
    status,
    allergens: ALLERGEN_CODES.filter((code) => allergens.statuses[code] === status),
  })).filter((group) => group.allergens.length > 0);
  const notes = ALLERGEN_CODES.flatMap((code) => {
    const text = pickText(allergens.notes[code], locale, defaultLocale);
    return text ? [{ allergen: code, text }] : [];
  });
  return { kind: 'confirmed', confirmedAt: allergens.confirmedAt, groups, notes };
}

/**
 * What the Phase 2 preview page lists (a plain list; P3-T02 gives it the real layout): every
 * category with its dishes in menu order, names in the reader's language, prices in the base
 * currency, and each dish's allergens in AS §4's groups.
 */
export function previewMenu(snapshot: MenuSnapshotContent, locale: Locale): PreviewMenu {
  const { restaurant } = snapshot;
  const fallback = restaurant.defaultLocale;
  const money = (minor: number) => formatMoney(minor, restaurant.currency.base, locale);
  const sections = snapshot.categories.map((category) => ({
    id: category.id,
    name: pickText(category.name, locale, fallback),
    description: pickText(category.description, locale, fallback) || null,
    dishes: category.itemIds.flatMap((id) => {
      const item = snapshot.items[id];
      if (!item) return [];
      const prices =
        item.variants.length > 0
          ? item.variants.map((variant) => ({
              label: pickText(variant.name, locale, fallback),
              amount: money(variant.price),
            }))
          : [{ label: null, amount: money(item.price) }];
      return [
        {
          id: item.id,
          name: pickText(item.name, locale, fallback),
          description: pickText(item.description, locale, fallback) || null,
          prices,
          allergens: previewAllergens(item.allergens, locale, fallback),
        },
      ];
    }),
  }));
  return {
    restaurantName: pickText(restaurant.name, locale, fallback),
    timezone: restaurant.timezone,
    sections: sections.filter((section) => section.dishes.length > 0),
  };
}

/** A date or time as a diner reads it, in the restaurant's time zone, always in Western digits. */
export function formatPreviewDate(
  iso: string,
  locale: Locale,
  timeZone: string,
  style: 'date' | 'time',
): string {
  return new Intl.DateTimeFormat(`${locale}-u-nu-latn`, {
    timeZone,
    ...(style === 'date' ? { dateStyle: 'medium' } : { timeStyle: 'short' }),
  }).format(new Date(iso));
}

/** One dish of a published menu as the dish page shows it, or null when the menu has no such dish. */
export function findDish(
  snapshot: MenuSnapshotContent,
  dishId: string,
  locale: Locale,
): PreviewDish | null {
  if (!Object.hasOwn(snapshot.items, dishId)) return null;
  for (const section of previewMenu(snapshot, locale).sections) {
    const dish = section.dishes.find((candidate) => candidate.id === dishId);
    if (dish) return dish;
  }
  return null;
}
