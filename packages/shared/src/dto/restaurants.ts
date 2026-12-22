import { z } from 'zod';

import { CURRENCIES, ORDERING_MODES, RESTAURANT_STATUSES } from '../enums.js';
import { type Locale, LOCALES } from '../i18n.js';
import { localizedTextSchema } from '../localized-text.js';
import { openingHoursSchema, openingHoursSlotSchema } from '../opening-hours.js';
import { restaurantThemeSchema, THEME_PRESETS } from '../theme.js';
import { imageViewSchema } from './assets.js';
import { nullableText } from './view.js';

/** The restaurant's public handle in diner URLs (DATA_MODEL §3: `[a-z0-9-]{3,48}`). */
export const restaurantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{3,48}$/, 'Use 3–48 lower-case letters, digits or hyphens');

// ── Field rules (ADR-037) ───────────────────────────────────────────────────────────────────

/** LBP amounts are rounded to one of these steps for display; 0 means not rounded. */
export const LBP_ROUNDING_STEPS = [0, 1_000, 5_000, 10_000] as const;
export type LbpRoundingStep = (typeof LBP_ROUNDING_STEPS)[number];

export const LBP_ROUNDING_MODES = ['nearest', 'up'] as const;
export type LbpRoundingMode = (typeof LBP_ROUNDING_MODES)[number];

/**
 * How diners see the menu (ADR-050): every category on one page (`list`, the default) or one
 * category at a time (`category`). The owner chooses; diners get no switch.
 */
export const MENU_LAYOUTS = ['list', 'category'] as const;
export type MenuLayout = (typeof MENU_LAYOUTS)[number];
export const DEFAULT_MENU_LAYOUT: MenuLayout = 'list';

/** Tax and service charge, in basis points: 3000 = 30 %. */
export const MAX_CHARGE_BPS = 3_000;

/** LBP per 1 USD. The ceiling only catches a typo with several extra zeros. */
export const MAX_LBP_RATE = 10_000_000;

const chargeBpsSchema = z.number().int().min(0).max(MAX_CHARGE_BPS);

const lbpRoundingStepSchema = z
  .number()
  .int()
  .refine((step) => (LBP_ROUNDING_STEPS as readonly number[]).includes(step), {
    error: `Use one of ${LBP_ROUNDING_STEPS.join(', ')}`,
  });

/** International format (E.164) once spaces, dashes and brackets are removed: `+96170123456`. */
export const e164PhoneSchema = z
  .string()
  .trim()
  .overwrite((value) => value.replace(/[\s().-]/g, ''))
  .regex(/^\+[1-9]\d{6,14}$/, 'Use the international format, like +961 70 123 456');

const PHONE_MESSAGE = 'Use 6 to 15 digits, with spaces, brackets, dashes and an optional +';

/** A phone number as printed on a menu: digits, spaces, brackets, dashes, an optional `+`. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ().-]{6,30}$/, PHONE_MESSAGE)
  .refine(
    (value) => {
      const digits = value.replace(/\D/g, '').length;
      return digits >= 6 && digits <= 15;
    },
    { error: PHONE_MESSAGE },
  );

/** Stored without the `@`, in lower case (Instagram handles are case-insensitive). */
export const instagramHandleSchema = z
  .string()
  .trim()
  .overwrite((value) => value.replace(/^@/, '').toLowerCase())
  .regex(/^[a-z0-9._]{1,30}$/, 'Use letters, digits, dots and underscores only');

function canonicalTimeZone(value: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return value;
  }
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** An IANA timezone such as `Asia/Beirut`, in its canonical spelling. */
export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .overwrite(canonicalTimeZone)
  .refine(isTimeZone, { error: 'Unknown timezone' });

/** Distinct content languages, stored in the order of `LOCALES` (English first, ADR-009). */
export const enabledLocalesSchema = z
  .array(z.enum(LOCALES))
  .min(1)
  .max(LOCALES.length)
  .refine((locales) => new Set(locales).size === locales.length, {
    error: 'Each language once',
  })
  .overwrite((locales) => LOCALES.filter((locale) => locales.includes(locale)));

const cityOrHandle = z.string().trim().min(1).max(100);

// ── Settings, by console section ────────────────────────────────────────────────────────────

/** Profile: what diners read about the restaurant. The logo and cover are set on their own. */
export const restaurantProfileSettingsSchema = z.strictObject({
  name: localizedTextSchema(100),
  /** Changeable once after creation (ADR-037): `409 SLUG_LOCKED` afterwards. */
  slug: restaurantSlugSchema,
  description: localizedTextSchema(500).nullable(),
  address: localizedTextSchema(200).nullable(),
  city: cityOrHandle.nullable(),
  phone: phoneSchema.nullable(),
  whatsappNumber: e164PhoneSchema.nullable(),
  instagramHandle: instagramHandleSchema.nullable(),
  timezone: timeZoneSchema,
  openingHours: openingHoursSchema,
});

/** Languages: the default must be one of the enabled ones (`restaurantSettingsIssues`). */
export const restaurantLanguageSettingsSchema = z.strictObject({
  defaultLocale: z.enum(LOCALES),
  enabledLocales: enabledLocalesSchema,
});

/** Currency and charges. The exchange rate has its own endpoint, which keeps its history. */
export const restaurantChargeSettingsSchema = z.strictObject({
  baseCurrency: z.enum(CURRENCIES),
  showSecondaryCurrency: z.boolean(),
  lbpRoundingStep: lbpRoundingStepSchema,
  lbpRoundingMode: z.enum(LBP_ROUNDING_MODES),
  taxRateBps: chargeBpsSchema,
  taxInclusive: z.boolean(),
  taxAppliesToService: z.boolean(),
  serviceChargeBps: chargeBpsSchema,
  serviceChargeLabel: localizedTextSchema(40).nullable(),
});

/** Ordering (GROUP_ORDERING §2). A new restaurant starts with both off (ADR-066). */
export const restaurantOrderingSettingsSchema = z.strictObject({
  orderingMode: z.enum(ORDERING_MODES),
  groupOrderingEnabled: z.boolean(),
  requireStaffApproval: z.boolean(),
  lockNewJoinersDefault: z.boolean(),
});

export const restaurantThemeSettingsSchema = z.strictObject({ theme: restaurantThemeSchema });

/** Menu layout (ADR-050). Like every setting but the rate, diners see it at the next publish. */
export const restaurantMenuLayoutSettingsSchema = z.strictObject({
  menuLayout: z.enum(MENU_LAYOUTS),
});

/**
 * Logo and cover (P2-T02.c): an uploaded image of the organisation that the worker has made
 * `ready`, or null for none. The API checks the asset; the database keeps it in the organisation.
 */
export const restaurantImageSettingsSchema = z.strictObject({
  logoAssetId: z.uuid().nullable(),
  coverAssetId: z.uuid().nullable(),
});

const settingsShape = {
  ...restaurantProfileSettingsSchema.shape,
  ...restaurantLanguageSettingsSchema.shape,
  ...restaurantChargeSettingsSchema.shape,
  ...restaurantOrderingSettingsSchema.shape,
  ...restaurantThemeSettingsSchema.shape,
  ...restaurantMenuLayoutSettingsSchema.shape,
  ...restaurantImageSettingsSchema.shape,
};

/** Every setting `PATCH /restaurants/{rid}` may change. */
export const restaurantSettingsSchema = z.strictObject(settingsShape);
export type RestaurantSettings = z.infer<typeof restaurantSettingsSchema>;

export interface RestaurantSettingsIssue {
  path: (string | number)[];
  message: string;
}

/**
 * Rules that span fields, checked on the settings as they will be once saved: the API checks
 * the merged restaurant, the console the form. Field-level rules live in the schemas above.
 */
export function restaurantSettingsIssues(
  settings: Pick<RestaurantSettings, 'defaultLocale' | 'enabledLocales'>,
): RestaurantSettingsIssue[] {
  const issues: RestaurantSettingsIssue[] = [];
  if (!settings.enabledLocales.includes(settings.defaultLocale)) {
    issues.push({
      path: ['enabledLocales'],
      message: 'The default language must be one of the enabled languages',
    });
  }
  return issues;
}

/**
 * `PATCH /v1/restaurants/{rid}`: any subset of the settings, at least one. A rule that spans
 * fields is checked here when the patch holds all of them, and always by the API on the merged
 * result.
 */
export const updateRestaurantSchema = z
  .strictObject(settingsShape)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { error: 'Change at least one setting' })
  .superRefine((patch, ctx) => {
    if (patch.defaultLocale === undefined || patch.enabledLocales === undefined) return;
    const { defaultLocale, enabledLocales } = patch;
    for (const issue of restaurantSettingsIssues({ defaultLocale, enabledLocales })) {
      ctx.addIssue({ code: 'custom', ...issue });
    }
  });
export type UpdateRestaurantInput = z.infer<typeof updateRestaurantSchema>;

/** Content languages a new restaurant starts with: English and Arabic, plus its default. */
export function initialEnabledLocales(defaultLocale: Locale): Locale[] {
  return LOCALES.filter((locale) => locale === defaultLocale || locale === 'en' || locale === 'ar');
}

/**
 * `POST /v1/restaurants` (onboarding "Create your restaurant", ADR-036): a draft restaurant in
 * the active organisation. Everything else keeps its defaults until the settings screens.
 */
export const createRestaurantSchema = z.strictObject({
  name: localizedTextSchema(100),
  slug: restaurantSlugSchema,
  defaultLocale: z.enum(LOCALES).default('en'),
  baseCurrency: z.enum(CURRENCIES).default('USD'),
});
export type CreateRestaurantInput = z.infer<typeof createRestaurantSchema>;

/** `PUT /v1/restaurants/{rid}/exchange-rate`: LBP per 1 USD, effective at once. */
export const setExchangeRateSchema = z.strictObject({
  lbpRate: z.number().int().min(1).max(MAX_LBP_RATE),
});
export type SetExchangeRateInput = z.infer<typeof setExchangeRateSchema>;

/** `GET /v1/restaurants/slug-availability?slug=`. */
export const slugAvailabilityQuerySchema = z.strictObject({ slug: restaurantSlugSchema });
export type SlugAvailabilityQuery = z.infer<typeof slugAvailabilityQuerySchema>;

/**
 * Whether a slug is free across every organisation. It says nothing about who holds a taken one;
 * the caller's own restaurants count as taken too.
 */
export const slugAvailabilitySchema = z.object({ slug: z.string(), available: z.boolean() });
export type SlugAvailability = z.infer<typeof slugAvailabilitySchema>;

// ── Views ───────────────────────────────────────────────────────────────────────────────────

/** Owner-written text as returned: any of the supported languages. */
export const localizedTextViewSchema = z.partialRecord(z.enum(LOCALES), z.string());

/** A restaurant in lists (the switcher, the organisation's restaurants). */
export const restaurantSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  slug: z.string(),
  name: localizedTextViewSchema,
  status: z.enum(RESTAURANT_STATUSES),
  defaultLocale: z.enum(LOCALES),
  timezone: z.string(),
  createdAt: z.iso.datetime(),
});
export type RestaurantView = z.infer<typeof restaurantSchema>;

/** One restaurant with every setting the console edits (`GET|PATCH /restaurants/{rid}`). */
export const restaurantDetailSchema = restaurantSchema.extend({
  description: localizedTextViewSchema.nullable(),
  address: localizedTextViewSchema.nullable(),
  city: nullableText('City, shown under the address'),
  phone: nullableText('Phone number as printed on the menu'),
  whatsappNumber: nullableText('WhatsApp number in E.164, e.g. +96170123456'),
  instagramHandle: nullableText('Instagram handle without the @'),
  openingHours: z.array(openingHoursSlotSchema),
  enabledLocales: z.array(z.enum(LOCALES)),
  baseCurrency: z.enum(CURRENCIES),
  showSecondaryCurrency: z.boolean(),
  lbpRate: z.number().int(),
  lbpRoundingStep: z.number().int(),
  lbpRoundingMode: z.enum(LBP_ROUNDING_MODES),
  taxRateBps: z.number().int(),
  taxInclusive: z.boolean(),
  taxAppliesToService: z.boolean(),
  serviceChargeBps: z.number().int(),
  serviceChargeLabel: localizedTextViewSchema.nullable(),
  orderingMode: z.enum(ORDERING_MODES),
  groupOrderingEnabled: z.boolean(),
  requireStaffApproval: z.boolean(),
  lockNewJoinersDefault: z.boolean(),
  theme: z.object({ preset: z.enum(THEME_PRESETS), primaryColor: z.string().optional() }),
  menuLayout: z.enum(MENU_LAYOUTS),
  logoAssetId: z.uuid().nullable(),
  coverAssetId: z.uuid().nullable(),
  /** The logo as diners will see it; null when there is none. */
  logo: imageViewSchema.nullable(),
  /** The cover photo as diners will see it; null when there is none. */
  cover: imageViewSchema.nullable(),
  /** Set once the slug has been changed; it cannot change again (ADR-037). */
  slugChangedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type RestaurantDetail = z.infer<typeof restaurantDetailSchema>;

/** Restaurants list query: cursor pagination (API §1). */
export const listRestaurantsQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListRestaurantsQuery = z.infer<typeof listRestaurantsQuerySchema>;

export const restaurantListSchema = z.object({
  items: z.array(restaurantSchema),
  nextCursor: z.uuid().nullable(),
});
export type RestaurantList = z.infer<typeof restaurantListSchema>;

/** `:rid` in console routes. */
export const restaurantParamsSchema = z.strictObject({ rid: z.uuid() });

/** One change of the exchange rate, newest first in the history. */
export const exchangeRateSchema = z.object({
  id: z.uuid(),
  lbpRate: z.number().int(),
  effectiveAt: z.iso.datetime(),
  /** Null when the member who set it has since been deleted. */
  setByUserId: z.uuid().nullable(),
});
export type ExchangeRateView = z.infer<typeof exchangeRateSchema>;

/** `GET /v1/restaurants/{rid}/exchange-rates`: cursor pagination, newest first. */
export const listExchangeRatesQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListExchangeRatesQuery = z.infer<typeof listExchangeRatesQuerySchema>;

export const exchangeRateListSchema = z.object({
  items: z.array(exchangeRateSchema),
  nextCursor: z.uuid().nullable(),
});
export type ExchangeRateList = z.infer<typeof exchangeRateListSchema>;
