import { type components } from '@radd/api-client';
import {
  type CreateRestaurantInput,
  createRestaurantSchema,
  type Currency,
  type Locale,
  LOCALES,
  type LocalizedText,
  type OpeningHours,
  restaurantChargeSettingsSchema,
  restaurantLanguageSettingsSchema,
  restaurantMenuLayoutSettingsSchema,
  restaurantOrderingSettingsSchema,
  restaurantProfileSettingsSchema,
  restaurantSettingsIssues,
  restaurantThemeSettingsSchema,
  setExchangeRateSchema,
  type ThemePreset,
} from '@radd/shared';

import { type Failure } from './auth-errors';
import { inputResolver } from './form-resolver';
import { bpsToPercent, parseWholeNumber, percentToBps } from './numbers';

/**
 * The settings forms (P2-T01.c): what each form holds, what it sends, and how the API's answer
 * becomes the form again. Forms hold text as typed (empty strings for "none", a percentage, a
 * rate with separators); the shared schemas check what is sent exactly as the API will
 * (ADR-037). Pure, so the rules are unit-tested without a browser.
 */

/** One restaurant with every setting the console edits (`GET|PATCH /restaurants/{rid}`). */
export type RestaurantDetail = components['schemas']['RestaurantDetailDto'];

/**
 * The settings sections in page order, by the ID of each section's element; the page's
 * "On this page" links point at them (`#profile`).
 */
export const SETTINGS_SECTIONS = [
  'profile',
  'images',
  'hours',
  'languages',
  'charges',
  'rate',
  'ordering',
  'layout',
  'theme',
] as const;

/** One text per content language, empty for none. */
export type LocalizedForm = Record<Locale, string>;

export function localizedToForm(value: Partial<Record<string, string>> | null): LocalizedForm {
  return Object.fromEntries(
    LOCALES.map((locale) => [locale, value?.[locale] ?? '']),
  ) as LocalizedForm;
}

/** The languages that have text; null when none has (the API's "no description"). */
export function localizedFromForm(form: LocalizedForm): LocalizedText | null {
  const entries = LOCALES.flatMap((locale) =>
    form[locale].trim() === '' ? [] : [[locale, form[locale]] as const],
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/** An optional single line: empty means none. */
function optional(value: string): string | null {
  return value.trim() === '' ? null : value;
}

const identity = (path: string) => path;

// ── Create ────────────────────────────────────────────────────────────────────────────────

export interface CreateRestaurantForm {
  name: string;
  slug: string;
  defaultLocale: Locale;
  baseCurrency: Currency;
}

/** The one name the owner types is the name in the main language they pick. */
export function createRestaurantInput(form: CreateRestaurantForm): unknown {
  return {
    name: { [form.defaultLocale]: form.name },
    slug: form.slug,
    defaultLocale: form.defaultLocale,
    baseCurrency: form.baseCurrency,
  };
}

export const createRestaurantResolver = inputResolver<CreateRestaurantForm, CreateRestaurantInput>(
  createRestaurantSchema,
  createRestaurantInput,
  { mapPath: (path) => (path.startsWith('name') ? 'name' : path) },
);

// ── Profile ───────────────────────────────────────────────────────────────────────────────

export interface ProfileForm {
  name: LocalizedForm;
  slug: string;
  description: LocalizedForm;
  address: LocalizedForm;
  city: string;
  phone: string;
  whatsappNumber: string;
  instagramHandle: string;
  timezone: string;
}

export function profileToForm(restaurant: RestaurantDetail): ProfileForm {
  return {
    name: localizedToForm(restaurant.name),
    slug: restaurant.slug,
    description: localizedToForm(restaurant.description),
    address: localizedToForm(restaurant.address),
    city: restaurant.city ?? '',
    phone: restaurant.phone ?? '',
    whatsappNumber: restaurant.whatsappNumber ?? '',
    instagramHandle: restaurant.instagramHandle ?? '',
    timezone: restaurant.timezone,
  };
}

export function profileInput(form: ProfileForm): unknown {
  return {
    // An empty name is sent as `{}`, so the schema says "at least one language".
    name: localizedFromForm(form.name) ?? {},
    slug: form.slug,
    description: localizedFromForm(form.description),
    address: localizedFromForm(form.address),
    city: optional(form.city),
    phone: optional(form.phone),
    whatsappNumber: optional(form.whatsappNumber),
    instagramHandle: optional(form.instagramHandle),
    timezone: form.timezone,
  };
}

export const profileSchema = restaurantProfileSettingsSchema.omit({ openingHours: true });
export type ProfileInput = ReturnType<typeof profileSchema.parse>;
export const profileResolver = inputResolver<ProfileForm, ProfileInput>(
  profileSchema,
  profileInput,
  {
    mapPath: identity,
  },
);

// ── Opening hours ─────────────────────────────────────────────────────────────────────────

export interface OpeningHoursForm {
  openingHours: { day: string; open: string; close: string }[];
}

export function openingHoursToForm(restaurant: RestaurantDetail): OpeningHoursForm {
  return {
    openingHours: restaurant.openingHours.map((slot) => ({
      day: String(slot.day),
      open: slot.open,
      close: slot.close,
    })),
  };
}

export function openingHoursInput(form: OpeningHoursForm): unknown {
  return {
    openingHours: form.openingHours.map((slot) => ({
      day: Number(slot.day),
      open: slot.open,
      close: slot.close,
    })),
  };
}

/** A new row: the day after the last one, or Monday, at the last row's times or lunch to late. */
export function nextOpeningHoursSlot(
  slots: OpeningHoursForm['openingHours'],
): OpeningHoursForm['openingHours'][number] {
  const last = slots.at(-1);
  if (!last) return { day: '1', open: '12:00', close: '23:00' };
  return { day: String((Number(last.day) + 1) % 7), open: last.open, close: last.close };
}

/** The profile's own opening-hours rule (`openingHoursSchema`), saved on its own. */
export const openingHoursFormSchema = restaurantProfileSettingsSchema.pick({ openingHours: true });
export const openingHoursResolver = inputResolver<OpeningHoursForm, { openingHours: OpeningHours }>(
  openingHoursFormSchema,
  openingHoursInput,
);

// ── Languages ─────────────────────────────────────────────────────────────────────────────

export interface LanguagesForm {
  defaultLocale: Locale;
  enabledLocales: Locale[];
}

export function languagesToForm(restaurant: RestaurantDetail): LanguagesForm {
  return {
    defaultLocale: restaurant.defaultLocale,
    enabledLocales: [...restaurant.enabledLocales],
  };
}

export const languagesResolver = inputResolver<LanguagesForm, LanguagesForm>(
  restaurantLanguageSettingsSchema,
  (form) => form,
  // The rule spanning both fields, as the API checks it on the merged settings.
  { crossCheck: (output) => restaurantSettingsIssues(output) },
);

// ── Currency and charges ──────────────────────────────────────────────────────────────────

export interface ChargesForm {
  baseCurrency: Currency;
  showSecondaryCurrency: boolean;
  lbpRoundingStep: string;
  lbpRoundingMode: 'nearest' | 'up';
  taxRate: string;
  taxInclusive: boolean;
  taxAppliesToService: boolean;
  serviceCharge: string;
  serviceChargeLabel: LocalizedForm;
}

export function chargesToForm(restaurant: RestaurantDetail): ChargesForm {
  return {
    baseCurrency: restaurant.baseCurrency,
    showSecondaryCurrency: restaurant.showSecondaryCurrency,
    lbpRoundingStep: String(restaurant.lbpRoundingStep),
    lbpRoundingMode: restaurant.lbpRoundingMode,
    taxRate: bpsToPercent(restaurant.taxRateBps),
    taxInclusive: restaurant.taxInclusive,
    taxAppliesToService: restaurant.taxAppliesToService,
    serviceCharge: bpsToPercent(restaurant.serviceChargeBps),
    serviceChargeLabel: localizedToForm(restaurant.serviceChargeLabel),
  };
}

/** A percentage the owner typed; NaN when it is not one, which the schema refuses as a type. */
function bpsOrNaN(text: string): number {
  return percentToBps(text) ?? Number.NaN;
}

export function chargesInput(form: ChargesForm): unknown {
  return {
    baseCurrency: form.baseCurrency,
    showSecondaryCurrency: form.showSecondaryCurrency,
    lbpRoundingStep: Number(form.lbpRoundingStep),
    lbpRoundingMode: form.lbpRoundingMode,
    taxRateBps: bpsOrNaN(form.taxRate),
    taxInclusive: form.taxInclusive,
    taxAppliesToService: form.taxAppliesToService,
    serviceChargeBps: bpsOrNaN(form.serviceCharge),
    serviceChargeLabel: localizedFromForm(form.serviceChargeLabel),
  };
}

const CHARGE_FIELDS: Readonly<Record<string, string>> = {
  taxRateBps: 'taxRate',
  serviceChargeBps: 'serviceCharge',
};

/** The form field that shows an issue (or an API error) on a charges path. */
export function chargesPath(path: string): string {
  return CHARGE_FIELDS[path] ?? path;
}

export type ChargesInput = ReturnType<typeof restaurantChargeSettingsSchema.parse>;
export const chargesResolver = inputResolver<ChargesForm, ChargesInput>(
  restaurantChargeSettingsSchema,
  chargesInput,
  { mapPath: chargesPath },
);

// ── Exchange rate ─────────────────────────────────────────────────────────────────────────

export interface ExchangeRateForm {
  lbpRate: string;
}

export const exchangeRateResolver = inputResolver<ExchangeRateForm, { lbpRate: number }>(
  setExchangeRateSchema,
  (form) => ({ lbpRate: parseWholeNumber(form.lbpRate) ?? Number.NaN }),
);

// ── Ordering ──────────────────────────────────────────────────────────────────────────────

/**
 * `requireStaffApproval` is not on the form: the ordering mode already says whether staff
 * accept each round, and nothing reads the column until Phase 4 decides what it adds (ADR-047).
 */
export const orderingSchema = restaurantOrderingSettingsSchema.omit({ requireStaffApproval: true });
export type OrderingForm = ReturnType<typeof orderingSchema.parse>;

export function orderingToForm(restaurant: RestaurantDetail): OrderingForm {
  return {
    orderingMode: restaurant.orderingMode,
    groupOrderingEnabled: restaurant.groupOrderingEnabled,
    lockNewJoinersDefault: restaurant.lockNewJoinersDefault,
  };
}

export const orderingResolver = inputResolver<OrderingForm, OrderingForm>(
  orderingSchema,
  (form) => form,
);

// ── Menu layout ───────────────────────────────────────────────────────────────────────────

/** One list or one category at a time (ADR-050); the form sends exactly what it holds. */
export type MenuLayoutForm = ReturnType<typeof restaurantMenuLayoutSettingsSchema.parse>;

export function menuLayoutToForm(restaurant: RestaurantDetail): MenuLayoutForm {
  return { menuLayout: restaurant.menuLayout };
}

export const menuLayoutResolver = inputResolver<MenuLayoutForm, MenuLayoutForm>(
  restaurantMenuLayoutSettingsSchema,
  (form) => form,
);

// ── Theme ─────────────────────────────────────────────────────────────────────────────────

export interface ThemeForm {
  preset: ThemePreset;
  /** `#rrggbb`, or empty for the preset's own colour. */
  primaryColor: string;
}

export function themeToForm(restaurant: RestaurantDetail): ThemeForm {
  return { preset: restaurant.theme.preset, primaryColor: restaurant.theme.primaryColor ?? '' };
}

export function themeInput(form: ThemeForm): unknown {
  const primaryColor = form.primaryColor.trim();
  return { theme: { preset: form.preset, ...(primaryColor ? { primaryColor } : {}) } };
}

export type ThemeInput = ReturnType<typeof restaurantThemeSettingsSchema.parse>;
export const themeResolver = inputResolver<ThemeForm, ThemeInput>(
  restaurantThemeSettingsSchema,
  themeInput,
  { mapPath: (path) => path.replace(/^theme\./, '') },
);

// ── API answers on a form ─────────────────────────────────────────────────────────────────

/**
 * Field errors to set from a refused write: the slug when it is taken, and each path a
 * `VALIDATION_FAILED` names, moved to the field that shows it. The type picks the message
 * (`validation.<field>.<type>`); `server` has none, so the field says "Check this field."
 */
export function serverFieldErrors(
  failure: Failure,
  mapPath: (path: string) => string = identity,
): Record<string, string> {
  if (failure.kind !== 'code') return {};
  if (failure.code === 'SLUG_TAKEN') return { slug: 'taken' };
  if (failure.code !== 'VALIDATION_FAILED') return {};
  return Object.fromEntries((failure.fields ?? []).map((path) => [mapPath(path), 'server']));
}
