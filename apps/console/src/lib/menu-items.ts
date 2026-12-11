import { toNestErrors, validateFieldsNatively } from '@hookform/resolvers';
import { type Resolver } from 'react-hook-form';
import { type z } from 'zod';

import { type components } from '@radd/api-client';
import {
  type AssetView,
  createMenuItemSchema,
  type Currency,
  defaultLanguageNameIssues,
  type DietTag,
  dishPriceIssues,
  dishVariantIssues,
  type ImageView,
  ingredientIssues,
  ITEM_NAME_MAX,
  type ItemTag,
  type Locale,
  LOCALES,
  MAX_INGREDIENTS,
  MAX_ITEM_MODIFIER_GROUPS,
  MAX_VARIANTS,
  moneyInputValue,
  parseMoney,
  replaceMenuItemIngredientsSchema,
  replaceMenuItemModifierGroupsSchema,
  replaceMenuItemVariantsSchema,
} from '@radd/shared';

import { issueErrors } from './form-resolver';
import { type ScheduleWindowForm } from './menu-categories';
import { parseWholeNumber } from './numbers';
import { type LocalizedForm, localizedFromForm, localizedToForm } from './restaurant-settings';

/**
 * The menu editor's dishes (P2-T04.b, ingredients and groups of options from P2-T05/T06,
 * ADR-038): what the dish drawer holds, what it sends, and the small rules the dish list shows. Pure, so the rules are unit-tested without a browser.
 * Prices are typed as text and become whole minor units through `parseMoney`; no float ever
 * holds an amount (CLAUDE §3.2).
 */

export type MenuItem = components['schemas']['MenuItemDto'];
export type MenuItemVariant = MenuItem['variants'][number];
export type MenuItemIngredient = MenuItem['ingredients'][number];

export { MAX_INGREDIENTS, MAX_ITEM_MODIFIER_GROUPS, MAX_VARIANTS };

// ── The dish form ───────────────────────────────────────────────────────────────────────────

export interface VariantForm {
  /** The size's ID once saved, so orders placed with it stay linked; empty for a new size. */
  variantId: string;
  name: LocalizedForm;
  /** As typed: "6.50", "٦٫٥", "580,000". */
  price: string;
  isDefault: boolean;
}

export interface IngredientForm {
  /** The ingredient's ID once saved, so a diner's "no onions" stays linked; empty for a new one. */
  ingredientId: string;
  name: LocalizedForm;
  /** Shown to diners on the dish page. */
  isKey: boolean;
  /** Diners may ask for the dish without it, at no charge. */
  isRemovable: boolean;
}

export interface DishForm {
  categoryId: string;
  name: LocalizedForm;
  description: LocalizedForm;
  /** The one price as typed; unused while the dish has sizes. */
  price: string;
  /** Sizes or portions (a diner picks one), instead of one price. */
  hasSizes: boolean;
  variants: VariantForm[];
  image: ImageView | null;
  isVisible: boolean;
  /** Offered only at set times (the windows), or whenever its category is. */
  limited: boolean;
  windows: ScheduleWindowForm[];
  /** Empty when not said, else "0" (not spicy) to "3". */
  spiceLevel: string;
  calories: string;
  prepMinutes: string;
  dietTags: DietTag[];
  itemTags: ItemTag[];
  /** A station's ID, or empty to follow the category's station. */
  kitchenStationId: string;
  /** In the order diners see them. */
  ingredients: IngredientForm[];
  /** The groups of options diners choose from, in the order shown. */
  modifierGroupIds: string[];
}

function variantsInOrder(item: MenuItem): MenuItemVariant[] {
  return [...item.variants].sort((a, b) => a.position - b.position);
}

function ingredientsInOrder(item: MenuItem): MenuItemIngredient[] {
  return [...item.ingredients].sort((a, b) => a.position - b.position);
}

function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

/** A dish as the drawer shows it; a new one starts in `categoryId`, visible, with one price. */
export function dishToForm(
  item: MenuItem | null,
  categoryId: string,
  currency: Currency,
): DishForm {
  const schedule = item?.availabilitySchedule ?? null;
  const variants = item ? variantsInOrder(item) : [];
  return {
    categoryId: item?.categoryId ?? categoryId,
    name: localizedToForm(item?.name ?? null),
    description: localizedToForm(item?.description ?? null),
    // With sizes the base price is neither shown nor charged, so it is not offered for editing.
    price: item && variants.length === 0 ? moneyInputValue(item.basePriceMinor, currency) : '',
    hasSizes: variants.length > 0,
    variants: variants.map((variant) => ({
      variantId: variant.id,
      name: localizedToForm(variant.name),
      price: moneyInputValue(variant.priceMinor, currency),
      isDefault: variant.isDefault,
    })),
    image: item?.image ?? null,
    isVisible: item?.isVisible ?? true,
    limited: schedule !== null,
    windows: schedule ? schedule.map((window) => ({ ...window, days: [...window.days] })) : [],
    spiceLevel: numberText(item?.spiceLevel),
    calories: numberText(item?.calories),
    prepMinutes: numberText(item?.prepMinutes),
    dietTags: [...(item?.dietTags ?? [])],
    itemTags: [...(item?.itemTags ?? [])],
    kitchenStationId: item?.kitchenStationId ?? '',
    ingredients: item
      ? ingredientsInOrder(item).map((ingredient) => ({
          ingredientId: ingredient.id,
          name: localizedToForm(ingredient.name),
          isKey: ingredient.isKey,
          isRemovable: ingredient.isRemovable,
        }))
      : [],
    modifierGroupIds: [...(item?.modifierGroupIds ?? [])],
  };
}

/** A new ingredient: shown to diners, not one they can leave out. */
export function newIngredient(): IngredientForm {
  return { ingredientId: '', name: localizedToForm(null), isKey: true, isRemovable: false };
}

/** The first size an owner adds: the dish's price so far, chosen by default. */
export function newVariant(price = '', isDefault = false): VariantForm {
  return { variantId: '', name: localizedToForm(null), price, isDefault };
}

/**
 * Turning sizes on: the dish's one price becomes the first size's, the default. Turning them
 * off: the default size's price becomes the one price if none is typed. Nothing typed is lost;
 * the hidden part is simply not sent.
 */
export function switchPricing(form: DishForm, hasSizes: boolean): Partial<DishForm> {
  if (hasSizes) {
    return form.variants.length > 0
      ? { hasSizes }
      : { hasSizes, variants: [newVariant(form.price, true)] };
  }
  const fallback = form.variants.find((variant) => variant.isDefault) ?? form.variants[0];
  return form.price.trim() === '' && fallback ? { hasSizes, price: fallback.price } : { hasSizes };
}

/** One size made the default; every other loses it. */
export function chooseDefaultVariant(
  variants: readonly VariantForm[],
  index: number,
): VariantForm[] {
  return variants.map((variant, at) => ({ ...variant, isDefault: at === index }));
}

/** A size removed; if it was the default, the first left takes over. */
export function removeVariant(variants: readonly VariantForm[], index: number): VariantForm[] {
  const next = variants.filter((_, at) => at !== index);
  if (next.length > 0 && !next.some((variant) => variant.isDefault)) {
    return chooseDefaultVariant(next, 0);
  }
  return next;
}

/** A tag chip pressed: added in the enum's order, or removed. */
export function toggleTag<T extends string>(tags: readonly T[], tag: T, order: readonly T[]): T[] {
  return tags.includes(tag)
    ? tags.filter((chosen) => chosen !== tag)
    : order.filter((candidate) => candidate === tag || tags.includes(candidate));
}

/**
 * A price as typed, in minor units. A dish tagged free may leave it empty (it is 0). NaN for
 * text that is not a price, which the schema refuses; `dishMoneyIssues` says why.
 */
function minorOrNaN(text: string, currency: Currency, free: boolean): number {
  if (free && text.trim() === '') return 0;
  const parsed = parseMoney(text, currency);
  return parsed.ok ? parsed.minor : Number.NaN;
}

/** An optional whole number such as calories: empty is none; anything else must be one. */
function optionalWhole(text: string): number | null {
  if (text.trim() === '') return null;
  return parseWholeNumber(text) ?? Number.NaN;
}

/**
 * What the drawer sends, on create and on save alike (a save then keeps only what changed,
 * `dishPatch`). `isAvailable` is never sent: the 86 switch has its own route and permission, and
 * a drawer open for a while must not undo a "sold out" set meanwhile.
 */
export function dishInput(form: DishForm, currency: Currency): unknown {
  const free = form.itemTags.includes('free');
  return {
    categoryId: form.categoryId,
    name: localizedFromForm(form.name) ?? {},
    description: localizedFromForm(form.description),
    ...(form.hasSizes ? {} : { basePriceMinor: minorOrNaN(form.price, currency, free) }),
    imageAssetId: form.image?.assetId ?? null,
    isVisible: form.isVisible,
    availabilitySchedule: form.limited ? form.windows : null,
    spiceLevel: form.spiceLevel === '' ? null : Number(form.spiceLevel),
    calories: optionalWhole(form.calories),
    prepMinutes: optionalWhole(form.prepMinutes),
    dietTags: form.dietTags,
    itemTags: form.itemTags,
    kitchenStationId: form.kitchenStationId === '' ? null : form.kitchenStationId,
    variants: form.hasSizes
      ? form.variants.map((variant) => ({
          ...(variant.variantId ? { id: variant.variantId } : {}),
          name: localizedFromForm(variant.name) ?? {},
          priceMinor: minorOrNaN(variant.price, currency, free),
          isDefault: variant.isDefault,
        }))
      : [],
    ingredients: form.ingredients.map((ingredient) => ({
      ...(ingredient.ingredientId ? { id: ingredient.ingredientId } : {}),
      name: localizedFromForm(ingredient.name) ?? {},
      isKey: ingredient.isKey,
      isRemovable: ingredient.isRemovable,
    })),
    modifierGroupIds: form.modifierGroupIds,
  };
}

/** The whole dish as checked in the browser: a create, with each kept size's ID allowed. */
const dishSchema = createMenuItemSchema.extend({
  variants: replaceMenuItemVariantsSchema.shape.variants,
  ingredients: replaceMenuItemIngredientsSchema.shape.ingredients,
  modifierGroupIds: replaceMenuItemModifierGroupsSchema.shape.groupIds,
});
export type DishInput = z.output<typeof dishSchema>;

interface FormIssue {
  path: readonly PropertyKey[];
  code: string;
  message: string;
}

/**
 * Why a typed price is not one (`empty`, `invalid`, `too_precise`, `negative`, `too_large`), at
 * the field that holds it, and a dish switched to sizes without any. Checked before the schema,
 * which would only say "not a number".
 */
export function dishMoneyIssues(form: DishForm, currency: Currency): FormIssue[] {
  const free = form.itemTags.includes('free');
  const check = (text: string, path: string[]): FormIssue[] => {
    if (free && text.trim() === '') return [];
    const parsed = parseMoney(text, currency);
    return parsed.ok ? [] : [{ path, code: parsed.error, message: parsed.error }];
  };
  if (!form.hasSizes) return check(form.price, ['price']);
  if (form.variants.length === 0) {
    return [{ path: ['variants'], code: 'too_small', message: 'Add at least one size' }];
  }
  return form.variants.flatMap((variant, index) =>
    check(variant.price, ['variants', String(index), 'price']),
  );
}

/**
 * Moves an issue to the field that shows it: "no name" to the name in the default language,
 * prices to their text fields, the schedule to its windows, a size the server no longer has
 * to the list of sizes.
 */
export function dishPath(path: string, defaultLocale: Locale): string {
  if (path === 'name' || path === 'description') return `${path}.${defaultLocale}`;
  if (path === 'basePriceMinor') return 'price';
  if (path === 'imageAssetId') return 'image';
  if (path === 'availabilitySchedule') return 'windows';
  if (path.startsWith('availabilitySchedule.')) {
    return path.replace(/^availabilitySchedule\./, 'windows.');
  }
  const variant = /^variants\.(\d+)\.(.+)$/.exec(path);
  if (variant) {
    const [, index = '0', rest = ''] = variant;
    if (rest === 'priceMinor') return `variants.${index}.price`;
    if (rest === 'name') return `variants.${index}.name.${defaultLocale}`;
    if (rest === 'id' || rest === 'isDefault') return 'variants';
  }
  const ingredient = /^ingredients\.(\d+)\.(.+)$/.exec(path);
  if (ingredient) {
    const [, index = '0', rest = ''] = ingredient;
    if (rest === 'name') return `ingredients.${index}.name.${defaultLocale}`;
    if (rest === 'id') return 'ingredients';
  }
  if (path.startsWith('modifierGroupIds.')) return 'modifierGroupIds';
  return path;
}

/**
 * Checks the dish as the API will: the typed prices first, then the shared schema, then the
 * shared rules (a name in the default language, prices above 0 unless free, sizes named apart
 * with one default). The submit handler gets what the schema produced.
 */
export function dishResolver(
  defaultLocale: Locale,
  currency: Currency,
): Resolver<DishForm, unknown, DishInput> {
  return (values, _context, options) => {
    const money = dishMoneyIssues(values, currency);
    const parsed = dishSchema.safeParse(dishInput(values, currency));
    const issues: FormIssue[] = parsed.success
      ? [
          ...defaultLanguageNameIssues(parsed.data.name, defaultLocale),
          // Sizes switched on with none yet is said once, at the list (`dishMoneyIssues`).
          ...(values.hasSizes && parsed.data.variants.length === 0
            ? []
            : dishPriceIssues(
                {
                  basePriceMinor: parsed.data.basePriceMinor ?? 0,
                  itemTags: parsed.data.itemTags ?? [],
                  variants: parsed.data.variants,
                },
                currency,
              )),
          ...dishVariantIssues(parsed.data.variants, defaultLocale),
          ...ingredientIssues(parsed.data.ingredients, defaultLocale),
        ].map((issue) => ({ ...issue, code: issue.code ?? 'custom' }))
      : parsed.error.issues;
    // The typed price's reason comes first: the schema would only say "not a number".
    const all = [...money, ...issues];
    if (parsed.success && all.length === 0) {
      if (options.shouldUseNativeValidation) validateFieldsNatively({}, options);
      return { values: parsed.data, errors: {} };
    }
    return {
      values: {},
      errors: toNestErrors(
        issueErrors(all, (path) => dishPath(path, defaultLocale)),
        options,
      ),
    };
  };
}

/** The tab of the drawer that shows a field, so a refused save opens where the problem is. */
export type DishTab =
  'basics' | 'prices' | 'ingredients' | 'allergens' | 'options' | 'visibility' | 'translations';

export function dishTabOf(path: string, defaultLocale: Locale): DishTab {
  const [field = '', locale] = path.split('.');
  if (field === 'price' || field === 'variants') return 'prices';
  if (field === 'ingredients') return 'ingredients';
  if (field === 'modifierGroupIds') return 'options';
  if (field === 'isVisible' || field === 'windows') return 'visibility';
  if ((field === 'name' || field === 'description') && locale && locale !== defaultLocale) {
    return 'translations';
  }
  return 'basics';
}

// ── What a save sends ───────────────────────────────────────────────────────────────────────

/** The dish as the API holds it, in the drawer's input's terms, to see what an edit changed. */
function storedInput(item: MenuItem): Record<string, unknown> {
  return {
    categoryId: item.categoryId,
    name: item.name,
    description: item.description,
    basePriceMinor: item.basePriceMinor,
    imageAssetId: item.imageAssetId,
    isVisible: item.isVisible,
    availabilitySchedule: item.availabilitySchedule,
    spiceLevel: item.spiceLevel,
    calories: item.calories,
    prepMinutes: item.prepMinutes,
    dietTags: [...item.dietTags].sort(),
    itemTags: [...item.itemTags].sort(),
    kitchenStationId: item.kitchenStationId,
    variants: variantsInOrder(item).map((variant) => ({
      id: variant.id,
      name: variant.name,
      priceMinor: variant.priceMinor,
      isDefault: variant.isDefault,
    })),
    ingredients: ingredientsInOrder(item).map((ingredient) => ({
      id: ingredient.id,
      name: ingredient.name,
      isKey: ingredient.isKey,
      isRemovable: ingredient.isRemovable,
    })),
    modifierGroupIds: item.modifierGroupIds,
  };
}

/** JSON with object keys sorted, so equal values compare equal whatever their key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : entry,
  );
}

/**
 * Only the fields an edit changed, so a save never overwrites what someone else changed
 * meanwhile in a field this owner did not touch, and an unchanged description never asks for the
 * allergens to be confirmed again. Empty when nothing changed.
 */
export function dishPatch(item: MenuItem, input: DishInput): Partial<DishInput> {
  const stored = storedInput(item);
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const comparable =
      key === 'dietTags' || key === 'itemTags' ? [...(value as string[])].sort() : value;
    if (canonical(comparable) !== canonical(stored[key])) patch[key] = value;
  }
  return patch;
}

/** A new dish's body: the sizes and ingredients have no IDs yet. */
export function dishCreateBody(input: DishInput) {
  return {
    ...input,
    variants: input.variants.map((variant) => ({
      name: variant.name,
      priceMinor: variant.priceMinor,
      isDefault: variant.isDefault,
    })),
    ingredients: input.ingredients.map((ingredient) => ({
      name: ingredient.name,
      isKey: ingredient.isKey,
      isRemovable: ingredient.isRemovable,
    })),
  };
}

/** Whether an edit changes a description, which asks for the allergens to be confirmed again. */
export function descriptionChanged(item: MenuItem | null, form: DishForm): boolean {
  if (!item) return false;
  return canonical(localizedFromForm(form.description)) !== canonical(item.description);
}

/**
 * What an edit changes that a confirmation of the dish's allergens vouched for (ALLERGEN_SAFETY
 * §3.5): its description, its ingredients (names, flags or order) or which groups of options it
 * has. The order of the groups is not one of them. Empty for a dish that is not confirmed.
 */
export function allergenChanges(
  item: MenuItem | null,
  form: DishForm,
): ('description' | 'ingredients' | 'options')[] {
  if (!item?.allergensConfirmedAt) return [];
  return basisChanges(item, form);
}

/**
 * The same changes whether or not the dish is confirmed: while the drawer holds any of them
 * unsaved, its allergens cannot be confirmed, as a confirmation vouches for the dish as saved.
 */
export function basisChanges(
  item: MenuItem | null,
  form: DishForm,
): ('description' | 'ingredients' | 'options')[] {
  if (!item) return [];
  const changes: ('description' | 'ingredients' | 'options')[] = [];
  if (descriptionChanged(item, form)) changes.push('description');
  const typed = form.ingredients.map((ingredient) => ({
    name: localizedFromForm(ingredient.name),
    isKey: ingredient.isKey,
    isRemovable: ingredient.isRemovable,
  }));
  const stored = ingredientsInOrder(item).map(({ name, isKey, isRemovable }) => ({
    name,
    isKey,
    isRemovable,
  }));
  if (canonical(typed) !== canonical(stored)) changes.push('ingredients');
  if (
    canonical([...form.modifierGroupIds].sort()) !== canonical([...item.modifierGroupIds].sort())
  ) {
    changes.push('options');
  }
  return changes;
}

/**
 * Whether two copies of a dish differ in what an allergen confirmation vouches for (AS §3.5): the
 * description, the ingredients (names, flags, order) or the set of groups of options. The drawer
 * checks the dish as saved against the copy it opened, so nobody confirms a recipe that someone
 * else changed while they were looking at the old one.
 */
export function basisDiffers(a: MenuItem, b: MenuItem): boolean {
  const basis = (item: MenuItem) =>
    canonical({
      description: item.description,
      ingredients: ingredientsInOrder(item).map(({ name, isKey, isRemovable }) => ({
        name,
        isKey,
        isRemovable,
      })),
      groups: [...item.modifierGroupIds].sort(),
    });
  return basis(a) !== basis(b);
}

/** An uploaded image as a dish shows it; null until the worker has made it ready. */
export function assetImage(asset: AssetView): ImageView | null {
  if (asset.status !== 'ready' || asset.width === null || asset.height === null) return null;
  return {
    assetId: asset.id,
    width: asset.width,
    height: asset.height,
    thumbhash: asset.thumbhash,
    variants: asset.variants,
  };
}

// ── The list ────────────────────────────────────────────────────────────────────────────────

/** The dishes of each category, in menu order (the draft lists them so). */
export function dishesByCategory(items: readonly MenuItem[]): Map<string, MenuItem[]> {
  const groups = new Map<string, MenuItem[]>();
  for (const item of items) {
    const group = groups.get(item.categoryId);
    if (group) group.push(item);
    else groups.set(item.categoryId, [item]);
  }
  return groups;
}

/** Each category's dish count as the list now holds it, for the categories' own list. */
export function withDishCounts<T extends { id: string; itemCount: number }>(
  categories: readonly T[],
  items: readonly MenuItem[],
): T[] {
  const groups = dishesByCategory(items);
  return categories.map((category) => ({
    ...category,
    itemCount: groups.get(category.id)?.length ?? 0,
  }));
}

/** The enabled languages a dish has no name in, which the list flags "Missing translation". */
export function missingNameLocales(item: MenuItem, enabledLocales: readonly string[]): Locale[] {
  return LOCALES.filter((locale) => enabledLocales.includes(locale) && !item.name[locale]?.trim());
}

/** The prices a diner may pay: the one price, or the cheapest and dearest size. */
export function dishPriceRange(item: MenuItem): { min: number; max: number; sizes: number } {
  if (item.variants.length === 0) {
    return { min: item.basePriceMinor, max: item.basePriceMinor, sizes: 0 };
  }
  const prices = item.variants.map((variant) => variant.priceMinor);
  return { min: Math.min(...prices), max: Math.max(...prices), sizes: prices.length };
}

/**
 * The language a quick edit of a dish's name changes: the reader's, if the restaurant shows it,
 * else the restaurant's default language.
 */
export function quickEditLocale(
  locale: string,
  enabledLocales: readonly string[],
  defaultLocale: Locale,
): Locale {
  const found = LOCALES.find((candidate) => candidate === locale);
  return found && enabledLocales.includes(found) ? found : defaultLocale;
}

/**
 * A quick edit of a dish's name in one language and of its one price: the change to send, or
 * the reason it is refused (`validation.dishName.<code>` or `validation.price.<code>`).
 */
export function quickEditPatch(
  item: MenuItem,
  { locale, name, price }: { locale: Locale; name: string; price: string | null },
  { defaultLocale, currency }: { defaultLocale: Locale; currency: Currency },
):
  | { ok: true; patch: { name?: Record<string, string>; basePriceMinor?: number } }
  | { ok: false; field: 'name' | 'price'; code: string } {
  const patch: { name?: Record<string, string>; basePriceMinor?: number } = {};
  const text = name.trim();
  if (text !== (item.name[locale] ?? '')) {
    if (text === '' && locale === defaultLocale)
      return { ok: false, field: 'name', code: 'custom' };
    if (text.length > ITEM_NAME_MAX) return { ok: false, field: 'name', code: 'too_big' };
    const others = Object.entries(item.name).filter(([language]) => language !== locale);
    const next: Record<string, string> = Object.fromEntries(
      text === '' ? others : [...others, [locale, text]],
    );
    if (Object.keys(next).length === 0) return { ok: false, field: 'name', code: 'too_small' };
    patch.name = next;
  }
  if (price !== null && item.variants.length === 0) {
    const free = item.itemTags.includes('free');
    const minor = minorOrNaN(price, currency, free);
    if (Number.isNaN(minor)) {
      const parsed = parseMoney(price, currency);
      return { ok: false, field: 'price', code: parsed.ok ? 'invalid' : parsed.error };
    }
    const [issue] = dishPriceIssues(
      { basePriceMinor: minor, itemTags: item.itemTags, variants: [] },
      currency,
    );
    if (issue) return { ok: false, field: 'price', code: issue.code };
    if (minor !== item.basePriceMinor) patch.basePriceMinor = minor;
  }
  return { ok: true, patch };
}

/** Moving a dish within its category: the same helper as categories, on any list with IDs. */
export { moveCategory as moveDish } from './menu-categories';

/** The flat list with one category's dishes replaced by `next`, as a reorder returns them. */
export function replaceCategoryDishes(
  items: readonly MenuItem[],
  categoryId: string,
  next: readonly MenuItem[],
): MenuItem[] {
  return [...items.filter((item) => item.categoryId !== categoryId), ...next];
}

/**
 * The flat list after a bulk action: changed dishes replaced where they are, except moved ones,
 * which go to the end of their new category (where the API put them).
 */
export function applyBulk(
  items: readonly MenuItem[],
  changed: readonly MenuItem[],
  moved: boolean,
): MenuItem[] {
  const byId = new Map(changed.map((item) => [item.id, item]));
  if (moved) return [...items.filter((item) => !byId.has(item.id)), ...changed];
  return items.map((item) => byId.get(item.id) ?? item);
}

/** The flat list with one dish replaced, or added at its category's end if it is new. */
export function upsertDish(items: readonly MenuItem[], item: MenuItem): MenuItem[] {
  const at = items.findIndex((candidate) => candidate.id === item.id);
  if (at < 0) return [...items, item];
  const previous = items[at];
  // A dish moved to another category goes to that category's end.
  if (previous && previous.categoryId !== item.categoryId) {
    return [...items.filter((candidate) => candidate.id !== item.id), item];
  }
  return items.map((candidate) => (candidate.id === item.id ? item : candidate));
}
