import { z } from 'zod';

import { allergenConfirmationStands } from '../allergens.js';
import { IMAGE_VARIANT_FORMATS } from '../dto/assets.js';
import {
  DEFAULT_MENU_LAYOUT,
  LBP_ROUNDING_MODES,
  localizedTextViewSchema,
  MENU_LAYOUTS,
  type MenuLayout,
} from '../dto/restaurants.js';
import { nullableText } from '../dto/view.js';
import {
  ALLERGEN_CODES,
  ALLERGEN_STATUSES,
  type AllergenCode,
  type AllergenStatus,
  CURRENCIES,
  type Currency,
  DIET_TAGS,
  type DietTag,
  ITEM_TAGS,
  type ItemTag,
  ORDERING_MODES,
  type OrderingMode,
} from '../enums.js';
import { type Locale, LOCALES } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import { type OpeningHours, openingHoursSchema } from '../opening-hours.js';
import { type RestaurantTheme, restaurantThemeSchema } from '../theme.js';
import { type AvailabilitySchedule, availabilityScheduleSchema } from './schedule.js';

/**
 * The published menu (DATA_MODEL §11, ADR-041): what diners, the AI context and the public API
 * read, built from the draft by one pure function so the API and the seed publish the same
 * thing. Allergen statuses are already filtered: a dish whose confirmation does not stand
 * (ADR-039) publishes every status as `unknown` and no notes. Live facts are left out and read
 * live instead: whether a dish or option is sold out (P2-T09), the exchange rate (ADR-037) and
 * whether the assistant is on (its kill switch, P7).
 */

/** Bump when the shape changes in a way readers must know about. */
export const MENU_SNAPSHOT_SCHEMA = 1;

/** A processed image as stored: CDN keys, never URLs, so a new CDN host needs no new version. */
export const snapshotImageSchema = z.object({
  width: z.int(),
  height: z.int(),
  thumbhash: nullableText('A tiny placeholder of the image, base64'),
  variants: z.array(
    z.object({ format: z.enum(IMAGE_VARIANT_FORMATS), width: z.int(), key: z.string() }),
  ),
});
export type SnapshotImage = z.infer<typeof snapshotImageSchema>;

const localized = localizedTextViewSchema;

export const snapshotRestaurantSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: localized,
  description: localized.nullable(),
  address: localized.nullable(),
  city: nullableText('City'),
  phone: nullableText('Phone number'),
  whatsappNumber: nullableText('WhatsApp number'),
  instagramHandle: nullableText('Instagram handle, without @'),
  logo: snapshotImageSchema.nullable(),
  cover: snapshotImageSchema.nullable(),
  theme: restaurantThemeSchema,
  /**
   * One category at a time (`category`) or every category on one page (ADR-050). Written only
   * for `category`: a snapshot without it, like every version published before P3-T02.a, means
   * `list`. Read it with `snapshotMenuLayout`. Leaving the default out keeps the content, and so
   * the hash, of a `list` restaurant what it was, so no restaurant shows a change to publish.
   */
  menuLayout: z.enum(MENU_LAYOUTS).optional(),
  timezone: z.string(),
  locales: z.array(z.enum(LOCALES)),
  defaultLocale: z.enum(LOCALES),
  currency: z.object({
    base: z.enum(CURRENCIES),
    showSecondary: z.boolean(),
    /** How LBP amounts are rounded; the rate itself is live (`/availability`). */
    rounding: z.object({ step: z.int(), mode: z.enum(LBP_ROUNDING_MODES) }),
  }),
  service: z.object({ bps: z.int(), label: localized.nullable() }),
  tax: z.object({ bps: z.int(), inclusive: z.boolean(), appliesToService: z.boolean() }),
  orderingMode: z.enum(ORDERING_MODES),
  groupOrdering: z.boolean(),
  openingHours: openingHoursSchema,
});

export const snapshotCategorySchema = z.object({
  id: z.uuid(),
  name: localized,
  description: localized.nullable(),
  schedule: availabilityScheduleSchema.nullable(),
  /** Its published dishes, in menu order. */
  itemIds: z.array(z.uuid()),
});

export const snapshotAllergensSchema = z.object({
  /** When the standing confirmation was made; null when there is none (AS §4 "never confirmed"). */
  confirmedAt: z.iso.datetime().nullable(),
  /** All 14; every one `unknown` unless the confirmation stands. */
  statuses: z.record(z.enum(ALLERGEN_CODES), z.enum(ALLERGEN_STATUSES)),
  /** The owner's notes per allergen, only while the confirmation stands. */
  notes: z.partialRecord(z.enum(ALLERGEN_CODES), localized),
});

export const snapshotItemSchema = z.object({
  id: z.uuid(),
  /** `D1`…`Dn` in menu order; stable within one version only. */
  token: z.string(),
  categoryId: z.uuid(),
  name: localized,
  description: localized.nullable(),
  image: snapshotImageSchema.nullable(),
  /** The price when the dish has no sizes. */
  price: z.int(),
  variants: z.array(
    z.object({ id: z.uuid(), name: localized, price: z.int(), default: z.boolean() }),
  ),
  spice: z.int().nullable(),
  calories: z.int().nullable(),
  diets: z.array(z.enum(DIET_TAGS)),
  tags: z.array(z.enum(ITEM_TAGS)),
  ingredients: z.array(
    z.object({ id: z.uuid(), name: localized, key: z.boolean(), removable: z.boolean() }),
  ),
  modifierGroupIds: z.array(z.uuid()),
  allergens: snapshotAllergensSchema,
  schedule: availabilityScheduleSchema.nullable(),
});

export const snapshotModifierGroupSchema = z.object({
  id: z.uuid(),
  /** `G1`…`Gn` in the order dishes first use them; stable within one version only. */
  token: z.string(),
  name: localized,
  min: z.int(),
  max: z.int(),
  options: z.array(
    z.object({
      id: z.uuid(),
      name: localized,
      delta: z.int(),
      default: z.boolean(),
      /** Empty unless the option's allergen impact is confirmed (AS §3.7). */
      addsAllergens: z.array(z.enum(ALLERGEN_CODES)),
      addsConfirmed: z.boolean(),
    }),
  ),
});

/** Everything a version holds except its number and time: what `snapshot_hash` covers. */
export const menuSnapshotContentSchema = z.object({
  schema: z.literal(MENU_SNAPSHOT_SCHEMA),
  restaurant: snapshotRestaurantSchema,
  categories: z.array(snapshotCategorySchema),
  items: z.record(z.uuid(), snapshotItemSchema),
  modifierGroups: z.record(z.uuid(), snapshotModifierGroupSchema),
  faq: z.array(z.object({ q: localized, a: localized })),
});
export type MenuSnapshotContent = z.infer<typeof menuSnapshotContentSchema>;

export const menuSnapshotSchema = menuSnapshotContentSchema.extend({
  version: z.int().min(1),
  publishedAt: z.iso.datetime(),
});
export type MenuSnapshot = z.infer<typeof menuSnapshotSchema>;
export type SnapshotItem = MenuSnapshot['items'][string];

/** The published layout; a snapshot that does not say is `list` (ADR-050). */
export function snapshotMenuLayout(content: Pick<MenuSnapshotContent, 'restaurant'>): MenuLayout {
  return content.restaurant.menuLayout ?? DEFAULT_MENU_LAYOUT;
}
export type SnapshotModifierGroup = MenuSnapshot['modifierGroups'][string];

// ── The draft, as the database loader hands it over ────────────────────────────────────────

export interface SnapshotDraftAllergenRow {
  allergen: AllergenCode;
  status: AllergenStatus;
  statusSetAt: Date | string | null;
  confirmedAt: Date | string | null;
  notes: LocalizedText | null;
}

export interface SnapshotDraftItem {
  id: string;
  categoryId: string;
  name: LocalizedText;
  description: LocalizedText | null;
  basePriceMinor: number;
  image: SnapshotImage | null;
  isVisible: boolean;
  availabilitySchedule: AvailabilitySchedule | null;
  spiceLevel: number | null;
  calories: number | null;
  dietTags: readonly DietTag[];
  itemTags: readonly ItemTag[];
  variants: readonly { id: string; name: LocalizedText; priceMinor: number; isDefault: boolean }[];
  ingredients: readonly { id: string; name: LocalizedText; isKey: boolean; isRemovable: boolean }[];
  modifierGroupIds: readonly string[];
  allergens: {
    confirmedAt: Date | string | null;
    needsReview: boolean;
    storedHash: string | null;
    /** `allergenBasisHash` of the dish as it is now. */
    currentHash: string;
    rows: readonly SnapshotDraftAllergenRow[];
  };
}

export interface SnapshotDraftGroup {
  id: string;
  name: LocalizedText;
  minSelect: number;
  maxSelect: number;
  options: readonly {
    id: string;
    name: LocalizedText;
    priceDeltaMinor: number;
    isDefault: boolean;
    addsAllergens: readonly AllergenCode[];
    addsAllergensConfirmedAt: Date | string | null;
  }[];
}

export interface SnapshotDraft {
  restaurant: {
    id: string;
    slug: string;
    name: LocalizedText;
    description: LocalizedText | null;
    address: LocalizedText | null;
    city: string | null;
    phone: string | null;
    whatsappNumber: string | null;
    instagramHandle: string | null;
    logo: SnapshotImage | null;
    cover: SnapshotImage | null;
    theme: RestaurantTheme;
    /** As stored; anything but `category` publishes as the default, `list`. */
    menuLayout: string;
    timezone: string;
    enabledLocales: readonly Locale[];
    defaultLocale: Locale;
    baseCurrency: Currency;
    showSecondaryCurrency: boolean;
    lbpRoundingStep: number;
    lbpRoundingMode: string;
    taxRateBps: number;
    taxInclusive: boolean;
    taxAppliesToService: boolean;
    serviceChargeBps: number;
    serviceChargeLabel: LocalizedText | null;
    orderingMode: OrderingMode;
    groupOrderingEnabled: boolean;
    openingHours: OpeningHours;
  };
  /** Live categories in menu order, hidden ones included. */
  categories: readonly {
    id: string;
    name: LocalizedText;
    description: LocalizedText | null;
    isVisible: boolean;
    availabilitySchedule: AvailabilitySchedule | null;
  }[];
  /** Live dishes of live categories in menu order, hidden ones included. */
  items: readonly SnapshotDraftItem[];
  /** Live groups with their live options in order. */
  modifierGroups: readonly SnapshotDraftGroup[];
  /** Active entries in order. */
  faq: readonly { question: LocalizedText; answer: LocalizedText }[];
}

// ── Building ────────────────────────────────────────────────────────────────────────────────

/** Text with its empty languages dropped, so stored drafts with `""` hash like ones without. */
function text(value: LocalizedText | null | undefined): LocalizedText | null {
  if (!value) return null;
  const entries = Object.entries(value as Record<string, string | undefined>).filter(
    ([, entry]) => typeof entry === 'string' && entry.trim() !== '',
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

const name = (value: LocalizedText): LocalizedText => text(value) ?? {};

const iso = (value: Date | string): string => new Date(value).toISOString();

const ALLERGEN_ORDER = new Map(ALLERGEN_CODES.map((code, index) => [code, index]));

/**
 * A dish's allergens as diners may see them. Only a standing confirmation (the snapshot rule of
 * ADR-039, the same function the console and API use) publishes the owner's statuses and notes;
 * anything else publishes all 14 as `unknown`, which diners read as "Not confirmed — ask staff".
 */
export function publishedAllergens(
  allergens: SnapshotDraftItem['allergens'],
): MenuSnapshotContent['items'][string]['allergens'] {
  const stands = allergenConfirmationStands({
    confirmedAt: allergens.confirmedAt,
    needsReview: allergens.needsReview,
    storedHash: allergens.storedHash,
    currentHash: allergens.currentHash,
    rows: allergens.rows,
  });
  const byCode = new Map(allergens.rows.map((row) => [row.allergen, row]));
  const statuses = Object.fromEntries(
    ALLERGEN_CODES.map((code) => [
      code,
      stands ? (byCode.get(code)?.status ?? 'unknown') : 'unknown',
    ]),
  ) as Record<AllergenCode, AllergenStatus>;
  const notes: Partial<Record<AllergenCode, LocalizedText>> = {};
  if (stands) {
    for (const code of ALLERGEN_CODES) {
      const note = text(byCode.get(code)?.notes);
      if (note) notes[code] = note;
    }
  }
  return {
    confirmedAt: stands && allergens.confirmedAt !== null ? iso(allergens.confirmedAt) : null,
    statuses,
    notes,
  };
}

/** Whether a dish's published allergens are the owner's confirmed ones. */
export function allergensPublishedConfirmed(item: Pick<SnapshotItem, 'allergens'>): boolean {
  return item.allergens.confirmedAt !== null;
}

/**
 * The published menu built from the draft: hidden categories and dishes, and categories left
 * with no dish, are left out; dishes get `D1`…`Dn` in menu order and the groups they use
 * `G1`…`Gn` in the order first used; allergen statuses follow `publishedAllergens`; suggestions
 * and anything else the owner works on (stations, positions, versions) never appear.
 */
export function buildMenuSnapshot(draft: SnapshotDraft): MenuSnapshotContent {
  const { restaurant } = draft;
  const visibleCategories = new Map(
    draft.categories.filter((category) => category.isVisible).map((c) => [c.id, c]),
  );
  const groupsById = new Map(draft.modifierGroups.map((group) => [group.id, group]));

  const items: MenuSnapshotContent['items'] = {};
  const itemIdsByCategory = new Map<string, string[]>();
  const groupTokens = new Map<string, string>();
  let dishCount = 0;
  for (const item of draft.items) {
    if (!item.isVisible || !visibleCategories.has(item.categoryId)) continue;
    dishCount += 1;
    const modifierGroupIds = item.modifierGroupIds.filter((id) => groupsById.has(id));
    for (const id of modifierGroupIds) {
      if (!groupTokens.has(id)) groupTokens.set(id, `G${String(groupTokens.size + 1)}`);
    }
    items[item.id] = {
      id: item.id,
      token: `D${String(dishCount)}`,
      categoryId: item.categoryId,
      name: name(item.name),
      description: text(item.description),
      image: item.image,
      price: item.basePriceMinor,
      variants: item.variants.map((variant) => ({
        id: variant.id,
        name: name(variant.name),
        price: variant.priceMinor,
        default: variant.isDefault,
      })),
      spice: item.spiceLevel,
      calories: item.calories,
      diets: [...item.dietTags],
      tags: [...item.itemTags],
      ingredients: item.ingredients.map((ingredient) => ({
        id: ingredient.id,
        name: name(ingredient.name),
        key: ingredient.isKey,
        removable: ingredient.isRemovable,
      })),
      modifierGroupIds,
      allergens: publishedAllergens(item.allergens),
      schedule: item.availabilitySchedule,
    };
    const list = itemIdsByCategory.get(item.categoryId) ?? [];
    list.push(item.id);
    itemIdsByCategory.set(item.categoryId, list);
  }

  const categories = draft.categories
    .filter((category) => category.isVisible && itemIdsByCategory.has(category.id))
    .map((category) => ({
      id: category.id,
      name: name(category.name),
      description: text(category.description),
      schedule: category.availabilitySchedule,
      itemIds: itemIdsByCategory.get(category.id) ?? [],
    }));

  const modifierGroups: MenuSnapshotContent['modifierGroups'] = {};
  for (const [id, token] of groupTokens) {
    const group = groupsById.get(id);
    if (!group) continue;
    modifierGroups[id] = {
      id,
      token,
      name: name(group.name),
      min: group.minSelect,
      max: group.maxSelect,
      options: group.options.map((option) => {
        const confirmed = option.addsAllergensConfirmedAt !== null;
        return {
          id: option.id,
          name: name(option.name),
          delta: option.priceDeltaMinor,
          default: option.isDefault,
          addsAllergens: confirmed
            ? [...new Set(option.addsAllergens)].sort(
                (a, b) => (ALLERGEN_ORDER.get(a) ?? 0) - (ALLERGEN_ORDER.get(b) ?? 0),
              )
            : [],
          addsConfirmed: confirmed,
        };
      }),
    };
  }

  return {
    schema: MENU_SNAPSHOT_SCHEMA,
    restaurant: {
      id: restaurant.id,
      slug: restaurant.slug,
      name: name(restaurant.name),
      description: text(restaurant.description),
      address: text(restaurant.address),
      city: restaurant.city,
      phone: restaurant.phone,
      whatsappNumber: restaurant.whatsappNumber,
      instagramHandle: restaurant.instagramHandle,
      logo: restaurant.logo,
      cover: restaurant.cover,
      theme: restaurant.theme,
      ...(restaurant.menuLayout === 'category' ? { menuLayout: 'category' as const } : {}),
      timezone: restaurant.timezone,
      locales: [...restaurant.enabledLocales],
      defaultLocale: restaurant.defaultLocale,
      currency: {
        base: restaurant.baseCurrency,
        showSecondary: restaurant.showSecondaryCurrency,
        rounding: {
          step: restaurant.lbpRoundingStep,
          mode: restaurant.lbpRoundingMode === 'up' ? 'up' : 'nearest',
        },
      },
      service: { bps: restaurant.serviceChargeBps, label: text(restaurant.serviceChargeLabel) },
      tax: {
        bps: restaurant.taxRateBps,
        inclusive: restaurant.taxInclusive,
        appliesToService: restaurant.taxAppliesToService,
      },
      orderingMode: restaurant.orderingMode,
      groupOrdering: restaurant.groupOrderingEnabled,
      openingHours: restaurant.openingHours,
    },
    categories,
    items,
    modifierGroups,
    faq: draft.faq.map((entry) => ({ q: name(entry.question), a: name(entry.answer) })),
  };
}

/** A version as stored and served: the content with its number and time. */
export function versionedSnapshot(
  content: MenuSnapshotContent,
  version: number,
  publishedAt: Date | string,
): MenuSnapshot {
  return { ...content, version, publishedAt: iso(publishedAt) };
}

/** The content of a stored version, without its number and time (what the hash covers). */
export function snapshotContent(snapshot: MenuSnapshot): MenuSnapshotContent {
  const { version: _version, publishedAt: _publishedAt, ...content } = snapshot;
  return content;
}

/** Published dishes in menu order. */
export function snapshotItemsInOrder(snapshot: MenuSnapshotContent): SnapshotItem[] {
  return snapshot.categories.flatMap((category) =>
    category.itemIds.flatMap((id) => {
      const item = snapshot.items[id];
      return item ? [item] : [];
    }),
  );
}
