import {
  ALLERGEN_CODES,
  type AllergenCode,
  type AllergenStatus,
  type AvailabilitySchedule,
  type Currency,
  formatLbpRate,
  formatPrice,
  type Locale,
  type LocalizedText,
  type MenuSnapshotContent,
  menuPreviewTokenSchema,
  type SnapshotImage,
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

/** The small icons after a dish's description (UX §6.2): vegan leaf, a chilli per spice level, star. */
export interface DishTags {
  vegan: boolean;
  /** 0 when not spicy, else 1 to 3 chillies. */
  spice: number;
  chefPick: boolean;
}

export interface PreviewDish {
  id: string;
  name: string;
  description: string | null;
  /** The dish's photo, if it has one; the row shows no empty box without it. */
  image: SnapshotImage | null;
  tags: DishTags;
  /**
   * One price with no label, or one per size with the size's name: the base currency, and the
   * other one when the restaurant shows it and the rate is known (ADR-051).
   */
  prices: { label: string | null; primary: string; secondary: string | null }[];
  allergens: PreviewAllergens;
}

export interface PreviewSection {
  id: string;
  name: string;
  description: string | null;
  /** When the category is served; null means whenever the restaurant is (ADR-042). */
  schedule: AvailabilitySchedule | null;
  dishes: PreviewDish[];
}

/** "Prices in USD. LBP at 89,500 per $1…" (UX §6.2), shown whenever a second price line is. */
export interface RateDisclosure {
  base: Currency;
  /** LBP per $1, grouped with Western digits: "89,500". */
  rate: string;
}

export interface PreviewMenu {
  restaurantName: string;
  timezone: string;
  sections: PreviewSection[];
  /** Null when no second price line shows (hidden by the restaurant, or the rate unknown). */
  rateDisclosure: RateDisclosure | null;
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
 * What the menu and preview pages list: every
 * category with its dishes in menu order, names in the reader's language, prices in the base
 * currency with the other one under them at `lbpRate` (ADR-051; null when the live rate could not
 * be read, so only the base price shows), and each dish's allergens in AS §4's groups.
 */
export function previewMenu(
  snapshot: MenuSnapshotContent,
  locale: Locale,
  lbpRate: number | null,
): PreviewMenu {
  const { restaurant } = snapshot;
  const fallback = restaurant.defaultLocale;
  const money = (minor: number) => formatPrice(minor, restaurant.currency, lbpRate, locale);
  const sections = snapshot.categories.map((category) => ({
    id: category.id,
    name: pickText(category.name, locale, fallback),
    description: pickText(category.description, locale, fallback) || null,
    schedule: category.schedule,
    dishes: category.itemIds.flatMap((id) => {
      const item = snapshot.items[id];
      if (!item) return [];
      const prices =
        item.variants.length > 0
          ? item.variants.map((variant) => ({
              label: pickText(variant.name, locale, fallback),
              ...money(variant.price),
            }))
          : [{ label: null, ...money(item.price) }];
      return [
        {
          id: item.id,
          name: pickText(item.name, locale, fallback),
          description: pickText(item.description, locale, fallback) || null,
          image: item.image,
          tags: {
            vegan: item.diets.includes('vegan'),
            spice: Math.max(0, item.spice ?? 0),
            chefPick: item.tags.includes('chef_pick'),
          },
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
    rateDisclosure: rateDisclosure(snapshot, lbpRate),
  };
}

/** The rate line for a menu, or null when it shows no second price line. */
export function rateDisclosure(
  snapshot: MenuSnapshotContent,
  lbpRate: number | null,
): RateDisclosure | null {
  const { currency } = snapshot.restaurant;
  return currency.showSecondary && lbpRate !== null
    ? { base: currency.base, rate: formatLbpRate(lbpRate) }
    : null;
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
  lbpRate: number | null,
): PreviewDish | null {
  if (!Object.hasOwn(snapshot.items, dishId)) return null;
  for (const section of previewMenu(snapshot, locale, lbpRate).sections) {
    const dish = section.dishes.find((candidate) => candidate.id === dishId);
    if (dish) return dish;
  }
  return null;
}
