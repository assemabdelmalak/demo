import {
  type Currency,
  type DietTag,
  draftDishIssues,
  type ImportDraftChange,
  type ImportDraftDish,
  importDraftDishChangesSchema,
  type ImportDraftView,
  type ItemTag,
  type Locale,
  type LocalizedText,
  type MenuRuleIssue,
  moneyInputValue,
  parseMoney,
  printedText,
} from '@radd/shared';

import { type LocalizedForm, localizedFromForm, localizedToForm } from './restaurant-settings';

/**
 * Checking the draft of an import beside its photos (P6-T03.b, ADR-078): which dishes a page has, which
 * of them need a look, and what the form of a dish sends. Pure, so the rules are unit-tested without a
 * browser. The API decides; this only keeps the console from offering what it would refuse.
 */

export type DraftCategory = ImportDraftView['categories'][number];
type DishSet = NonNullable<Extract<ImportDraftChange, { kind: 'dish' }>['set']>;

export interface ReviewRules {
  /** The restaurant's currency, as the draft says it. */
  currency: Currency;
  defaultLocale: Locale;
}

// ── A page of the draft ─────────────────────────────────────────────────────────────────────

/** `look`: it has a flag or lacks something. `clear`: it waits, and nothing is odd about it. */
export type DishState = 'accepted' | 'left_out' | 'look' | 'clear';

export function dishState(dish: ImportDraftDish, rules: ReviewRules): DishState {
  if (dish.decision !== 'pending') return dish.decision;
  return dish.flags.length > 0 || draftDishIssues(dish, rules).length > 0 ? 'look' : 'clear';
}

export interface PageReview {
  /** The categories that have dishes on this page, in the menu's order, with only those dishes. */
  categories: { category: DraftCategory; dishes: { dish: ImportDraftDish; state: DishState }[] }[];
  counts: Record<DishState | 'dishes' | 'waiting', number>;
}

export function pageReview(
  draft: Pick<ImportDraftView, 'categories'>,
  pageId: string,
  rules: ReviewRules,
): PageReview {
  const categories = draft.categories.flatMap((category) => {
    const dishes = category.dishes
      .filter((dish) => dish.pageId === pageId)
      .map((dish) => ({ dish, state: dishState(dish, rules) }));
    return dishes.length > 0 ? [{ category, dishes }] : [];
  });
  const states = categories.flatMap(({ dishes }) => dishes.map(({ state }) => state));
  const count = (state: DishState) => states.filter((one) => one === state).length;
  const [look, clear] = [count('look'), count('clear')];
  return {
    categories,
    counts: {
      dishes: states.length,
      waiting: look + clear,
      look,
      clear,
      accepted: count('accepted'),
      left_out: count('left_out'),
    },
  };
}

/** The next page with a dish that waits, after this one and then from the start; null when none has. */
export function nextWaitingPage(
  draft: Pick<ImportDraftView, 'categories' | 'pages'>,
  pageId: string,
): string | null {
  const waiting = new Set(
    draft.categories.flatMap(({ dishes }) =>
      dishes.filter(({ decision }) => decision === 'pending').map((dish) => dish.pageId),
    ),
  );
  const at = draft.pages.findIndex(({ id }) => id === pageId);
  const others = [...draft.pages.slice(at + 1), ...draft.pages.slice(0, Math.max(at, 0))];
  return others.find(({ id }) => waiting.has(id))?.id ?? null;
}

/**
 * The prices as the menu prints them, when what is shown is not simply that: worked out from an answer
 * or a rate, typed by the owner, unknown, or one of two currencies. Empty otherwise.
 */
export function printedPrices(
  { printed, prices }: Pick<ImportDraftDish, 'printed' | 'prices'>,
  currency: Currency,
): string[] {
  // A price the owner typed has no printed one of its own.
  const simply =
    prices.length === printed.length &&
    prices.every(({ minor, printedIndex }) => {
      const price = printed[printedIndex ?? -1];
      return minor !== null && price?.currency === currency && price.minor === minor;
    });
  return simply ? [] : printed.map(({ label, text }) => (label ? `${label}: ${text}` : text));
}

// ── What stops a dish, in words ─────────────────────────────────────────────────────────────

/** Message keys under `imports.review.needs`. */
export type DishNeed =
  | 'name'
  | 'price'
  | 'priceOrFree'
  | 'freePriced'
  | 'sizeName'
  | 'optionName'
  | 'optionPrice'
  | 'ingredientName'
  | 'other';

/** What a dish still needs before it can be accepted, each said once. */
export function dishNeeds(dish: ImportDraftDish, rules: ReviewRules): DishNeed[] {
  const need = ({ path, code }: MenuRuleIssue): DishNeed => {
    const [field, , part] = path;
    if (field === 'name') return 'name';
    if (field === 'ingredients') return 'ingredientName';
    if (field === 'options') {
      return part === 'name' ? 'optionName' : part === 'minor' ? 'optionPrice' : 'other';
    }
    if (field !== 'prices') return 'other';
    if (part === 'name') return 'sizeName';
    if (code === 'price_required') return 'priceOrFree';
    if (code === 'free_priced') return 'freePriced';
    return part === 'minor' ? 'price' : 'other';
  };
  const needs = [...new Set(draftDishIssues(dish, rules).map(need))];
  // A price nobody knows is not also "above zero".
  return needs.filter((one) => one !== 'priceOrFree' || !needs.includes('price'));
}

// ── The form of a dish ──────────────────────────────────────────────────────────────────────

export interface DraftPriceForm {
  label: LocalizedForm;
  /** As typed. */
  price: string;
}

export interface DraftOptionForm {
  name: LocalizedForm;
  /** As typed; "0" costs nothing more. Empty while nobody knows it. */
  price: string;
}

export interface DraftDishForm {
  categoryId: string;
  name: LocalizedForm;
  description: LocalizedForm;
  prices: DraftPriceForm[];
  options: DraftOptionForm[];
  ingredients: { name: LocalizedForm }[];
  dietTags: DietTag[];
  tags: ItemTag[];
  spicy: boolean;
}

export const newPrice = (): DraftPriceForm => ({ label: localizedToForm(null), price: '' });
export const newDraftOption = (): DraftOptionForm => ({ name: localizedToForm(null), price: '' });

const typedPrice = (minor: number | null, currency: Currency) =>
  minor === null ? '' : moneyInputValue(minor, currency);

export function draftDishToForm(
  dish: ImportDraftDish,
  categoryId: string,
  currency: Currency,
): DraftDishForm {
  return {
    categoryId,
    name: localizedToForm(dish.name),
    description: localizedToForm(dish.description),
    prices:
      dish.prices.length === 0
        ? [newPrice()]
        : dish.prices.map(({ label, minor }) => ({
            label: localizedToForm(label),
            price: typedPrice(minor, currency),
          })),
    options: dish.options.map(({ name, minor }) => ({
      name: localizedToForm(name),
      price: typedPrice(minor, currency),
    })),
    ingredients: dish.ingredients.map((name) => ({ name: localizedToForm(name) })),
    dietTags: dish.diets.map(({ tag }) => tag),
    tags: [...dish.tags],
    spicy: dish.spicy,
  };
}

/**
 * The form of a dish the reading left out. A name that was seen is put in the language of its script; a
 * price that was seen is not filled in, so that a person types it from the photo.
 */
export function missingDishForm(categoryId: string, seenName = ''): DraftDishForm {
  const name: LocalizedText = Object.assign(
    {},
    ...seenName
      .split('/')
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .map((part) => printedText(part, {})),
  ) as LocalizedText;
  return {
    categoryId,
    name: localizedToForm(name),
    description: localizedToForm(null),
    prices: [newPrice()],
    options: [],
    ingredients: [],
    dietTags: [],
    tags: [],
    spicy: false,
  };
}

/** The field of the form an issue belongs to. */
export function draftDishPath(path: string, defaultLocale: Locale): string {
  if (path === 'name') return `name.${defaultLocale}`;
  if (path === 'description') return `description.${defaultLocale}`;
  if (path === 'prices') return 'prices.0.price';
  return path
    .replace(/^(prices|options)\.(\d+)\.minor$/, '$1.$2.price')
    .replace(/^prices\.(\d+)\.(?:name|label)$/, `prices.$1.label.${defaultLocale}`)
    .replace(/^prices\.(\d+)\.name\./, 'prices.$1.label.')
    .replace(/^options\.(\d+)\.name$/, `options.$1.name.${defaultLocale}`)
    .replace(/^ingredients\.(\d+)(?:\.name)?$/, `ingredients.$1.name.${defaultLocale}`)
    .replace(/^ingredients\.(\d+)\.(ar|en|fr)$/, 'ingredients.$1.name.$2');
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type DraftDishCheck =
  /** `set` is undefined when nothing was changed. */
  | { ok: true; set: DishSet | undefined }
  /** Message codes (`validation.<field>.<code>`) by field of the form. */
  | { ok: false; errors: Record<string, string> };

/**
 * What a form sends: only the fields that were changed, so that a mark or a flag on another field stays.
 * To accept, the dish as it will be must have everything the menu asks for; to save it for later, only
 * what was typed must be right.
 */
export function checkDraftDish(
  dish: ImportDraftDish,
  categoryId: string,
  form: DraftDishForm,
  { accept, rules }: { accept: boolean; rules: ReviewRules },
): DraftDishCheck {
  const { currency, defaultLocale } = rules;
  const before = draftDishToForm(dish, categoryId, currency);
  const free = form.tags.includes('free');
  const errors: Record<string, string> = {};
  const minorAt = (path: string, text: string, costsNothing: boolean): number => {
    if (costsNothing && text.trim() === '') return 0;
    const parsed = parseMoney(text, currency);
    if (parsed.ok) return parsed.minor;
    errors[path] = parsed.error;
    return 0;
  };
  const freeNow = free && form.prices.some(({ price }) => price.trim() === '');

  const set: DishSet = {
    ...(form.categoryId === before.categoryId ? {} : { categoryId: form.categoryId }),
    ...(same(form.name, before.name) ? {} : { name: localizedFromForm(form.name) ?? {} }),
    ...(same(form.description, before.description)
      ? {}
      : { description: localizedFromForm(form.description) }),
    ...(same(form.prices, before.prices) && !freeNow
      ? {}
      : {
          prices: form.prices.map(({ label, price }, index) => ({
            label: localizedFromForm(label),
            minor: minorAt(`prices.${String(index)}.price`, price, free),
          })),
        }),
    ...(same(form.options, before.options)
      ? {}
      : {
          options: form.options.map(({ name, price }, index) => ({
            name: localizedFromForm(name) ?? {},
            minor: minorAt(`options.${String(index)}.price`, price, false),
          })),
        }),
    ...(same(form.ingredients, before.ingredients)
      ? {}
      : { ingredients: form.ingredients.map(({ name }) => localizedFromForm(name) ?? {}) }),
    ...(same([...form.dietTags].sort(), [...before.dietTags].sort())
      ? {}
      : { dietTags: form.dietTags }),
    ...(same([...form.tags].sort(), [...before.tags].sort()) ? {} : { tags: form.tags }),
    ...(form.spicy === before.spicy ? {} : { spicy: form.spicy }),
  };
  const changed = Object.keys(set).length > 0;
  const parsed = changed ? importDraftDishChangesSchema.safeParse(set) : null;
  const note = (path: readonly PropertyKey[], code: string) => {
    errors[draftDishPath(path.map(String).join('.'), defaultLocale)] ??= code;
  };
  if (parsed && !parsed.success) {
    for (const { path, code } of parsed.error.issues) note(path, code);
  }
  if (accept) {
    const values = parsed?.success ? parsed.data : set;
    const willBe: ImportDraftDish = {
      ...dish,
      ...(values.name ? { name: values.name } : {}),
      ...(values.tags ? { tags: values.tags } : {}),
      ...(values.ingredients ? { ingredients: values.ingredients } : {}),
      ...(values.prices
        ? {
            prices: values.prices.map(({ label, minor }) => ({
              label: label ?? {},
              minor,
              printedIndex: null,
            })),
          }
        : {}),
      ...(values.options
        ? { options: values.options.map((option) => ({ ...option, printed: null })) }
        : {}),
    };
    for (const { path, code } of draftDishIssues(willBe, rules)) {
      note(path, code === 'price_unknown' ? 'empty' : (code ?? 'custom'));
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, set: parsed?.success ? parsed.data : undefined };
}

type NewDish = Omit<Extract<ImportDraftChange, { kind: 'add_dish' }>, 'kind' | 'pageId'>;

/** A dish the reading left out, as the form of `missingDishForm` holds it. */
export function checkNewDish(
  form: DraftDishForm,
  rules: ReviewRules,
): { ok: true; dish: NewDish } | { ok: false; errors: Record<string, string> } {
  const checked = checkDraftDish(NOTHING, form.categoryId, form, { accept: true, rules });
  if (!checked.ok) return checked;
  const { name = {}, prices = [] } = checked.set ?? {};
  return { ok: true, dish: { categoryId: form.categoryId, name, prices } };
}

const NOTHING: ImportDraftDish = {
  id: '',
  pageId: '',
  alsoOn: [],
  name: {},
  description: {},
  printed: [],
  prices: [],
  pricesFrom: 'owner',
  options: [],
  optionsFrom: 'owner',
  ingredients: [],
  diets: [],
  tags: [],
  spicy: false,
  allergens: [],
  suggestions: null,
  claims: [],
  flags: [],
  unsure: [],
  secondReading: null,
  menuItemId: null,
  decision: 'pending',
  edited: false,
  translationMeta: {},
};

/** The paths of the form that a refused save names (`change.set.prices.0.minor`). */
export function refusedPaths(fields: readonly string[], defaultLocale: Locale): string[] {
  return fields.flatMap((field) => {
    const path = /^change\.(?:set\.)?(.+)$/.exec(field)?.[1];
    return path ? [draftDishPath(path, defaultLocale)] : [];
  });
}

/** Which message group (`validation.<group>`) speaks about a field of the form. */
export function draftFieldGroup(path: string) {
  if (path.startsWith('name.')) return 'dishName' as const;
  if (path.startsWith('description.')) return 'dishDescription' as const;
  if (path === 'categoryId') return 'dishCategory' as const;
  if (path.endsWith('.price')) return 'price' as const;
  if (path.startsWith('prices.')) return 'sizeName' as const;
  if (path.startsWith('options.')) return 'optionName' as const;
  return 'ingredientName' as const;
}
