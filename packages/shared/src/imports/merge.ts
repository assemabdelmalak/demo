import { canonicalJson } from '../allergens.js';
import { INGREDIENT_NAME_MAX, MODIFIER_OPTION_NAME_MAX, VARIANT_NAME_MAX } from '../dto/menu.js';
import { type Currency } from '../enums.js';
import { type Locale } from '../i18n.js';
import { uuidv7 } from '../ids.js';
import { type LocalizedText } from '../localized-text.js';
import { comparableAmount } from '../money/menu-price.js';
import { nameLetters, nameSpelling } from '../search/normalize.js';
import {
  machineLocales,
  ownWords,
  type TranslationMeta,
  withMachine,
} from '../translation/meta.js';
import {
  type ImportDraft,
  type ImportDraftCategory,
  type ImportDraftDish,
  printedText,
  settleDraft,
} from './draft.js';
import { type ImportedDish, type ImportedPage, type ImportedPrice } from './page.js';

/**
 * The pages of an import put together (P6-T02.c, ADR-078). Code only: no model is asked. The rule
 * is that no dish is ever lost: only two entries that say the same become one, and what merely looks
 * alike stays twice and is flagged.
 */

export interface PageToMerge {
  id: string;
  /** Which reading of the page it is (`import_job_pages.attempts`). */
  attempt: number;
  page: ImportedPage;
}

export interface MergeContext {
  restaurant: { currency: Currency; defaultLocale: Locale };
  /** Every page of the import in the menu's order, read or not. */
  pageOrder: readonly string[];
  /** The menu as it is, to point out what is on it already. */
  onMenu: OnMenu;
}

/** The dish of the menu with this name in some language, however it is spelled. */
export type OnMenu = (name: LocalizedText) => string | null;

const spellings = (name: LocalizedText): string[] =>
  Object.values(name)
    .map(nameSpelling)
    .filter((spelling) => spelling !== '');

export function menuLookup(items: readonly { id: string; name: LocalizedText }[]): OnMenu {
  const bySpelling = new Map(
    items.flatMap(({ id, name }) => spellings(name).map((spelling) => [spelling, id] as const)),
  );
  return (name) => {
    for (const spelling of spellings(name)) {
      const id = bySpelling.get(spelling);
      if (id !== undefined) return id;
    }
    return null;
  };
}

/** A printed line about prices that speaks of thousands. It makes us ask, never multiply. */
const THOUSANDS = /thousand|milliers|(?<!\p{L})ب?(?:ال)?(?:[آا]لاف|[أا]لف)(?!\p{L})|000/iu;

const NO_DRAFT = (currency: Currency): ImportDraft => ({
  format: 1,
  currency,
  answers: { currency: null, thousands: null, convert: null },
  rate: null,
  thousandsPrinted: false,
  translationFailure: null,
  suggestionFailure: null,
  readings: {},
  categories: [],
});

// ── From a page to the draft ────────────────────────────────────────────────────────────────

function newDish(read: ImportedDish, pageId: string, onMenu: OnMenu): ImportDraftDish {
  let cut = false as boolean;
  const short = (text: string, max: number) => {
    if (text.length <= max) return text;
    cut = true;
    return text
      .slice(0, max)
      .replace(/[\ud800-\udbff]$/, '')
      .trimEnd();
  };
  const seen = new Set<string>();
  const ingredients = read.ingredients.flatMap((text) => {
    const own = short(text, INGREDIENT_NAME_MAX);
    if (seen.has(own.toLowerCase())) return [];
    seen.add(own.toLowerCase());
    return printedText(own, read.names);
  });
  const menuItemId = onMenu(read.names);
  const dish: ImportDraftDish = {
    id: uuidv7(),
    pageId,
    alsoOn: [],
    name: read.names,
    description: read.descriptions,
    printed: read.prices.map((price) => ({
      ...price,
      label: price.label && short(price.label, VARIANT_NAME_MAX),
    })),
    prices: [],
    pricesFrom: 'menu',
    options: read.options.map(({ name, price }) => ({
      name: printedText(short(name, MODIFIER_OPTION_NAME_MAX), read.names),
      printed: price,
      minor: null,
    })),
    optionsFrom: 'menu',
    ingredients,
    diets: read.diets,
    tags: read.tags,
    spicy: read.spicy,
    allergens: read.allergens,
    suggestions: null,
    claims: read.claims,
    flags: read.flags,
    unsure: read.unsure,
    secondReading: read.secondReading,
    menuItemId,
    // An import never changes a dish of the menu (the owner's answer 8 of 2026-12-28).
    decision: menuItemId === null ? 'pending' : 'left_out',
    edited: false,
    translationMeta: {},
  };
  return cut && !dish.flags.includes('text_cut')
    ? { ...dish, flags: [...dish.flags, 'text_cut'] }
    : dish;
}

// ── One dish printed twice ──────────────────────────────────────────────────────────────────

const shared = (a: LocalizedText, b: LocalizedText) =>
  Object.entries(a).flatMap(([locale, text]) => {
    const other = b[locale as Locale];
    return other === undefined ? [] : [nameLetters(text) === nameLetters(other)];
  });

/** The same in every language both have, and at least in one. */
const sameName = (a: LocalizedText, b: LocalizedText) => {
  const found = shared(a, b);
  return found.length > 0 && found.every(Boolean) && Object.values(a).some(nameLetters);
};

function samePrices(a: readonly ImportedPrice[], b: readonly ImportedPrice[]): boolean {
  const key = (prices: readonly ImportedPrice[]) =>
    prices
      .map(({ label, amount, currency }) =>
        amount === null
          ? null
          : `${nameLetters(label ?? '')}|${String(comparableAmount(amount))}|${currency ?? ''}`,
      )
      .sort();
  const [own, other] = [key(a), key(b)];
  return (
    own.length > 0 &&
    own.length === other.length &&
    own.every((price, index) => price !== null && price === other[index])
  );
}

/** The same extras at the same prices, in any order; a translation of one is no difference. */
function sameOptions({ options: a }: ImportDraftDish, { options: b }: ImportDraftDish): boolean {
  if (a.length === 0 || b.length === 0) return true;
  const left = [...b];
  const found = a.every(({ name, printed }) => {
    const at = left.findIndex(
      (one) => (one.printed?.amount ?? '') === (printed?.amount ?? '') && sameName(one.name, name),
    );
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
  return found && left.length === 0;
}

const printedName = ({ name, translationMeta }: ImportDraftDish) =>
  ownWords(name, translationMeta, 'name');
const printedDescription = ({ description, translationMeta }: ImportDraftDish) =>
  ownWords(description, translationMeta, 'description');

/**
 * Whether two entries say the same dish: name, prices, and nothing else that tells them apart. Only
 * what is printed counts, not what a translation made of it.
 */
const isSameDish = (a: ImportDraftDish, b: ImportDraftDish): boolean =>
  sameName(printedName(a), printedName(b)) &&
  samePrices(a.printed, b.printed) &&
  shared(printedDescription(a), printedDescription(b)).every(Boolean) &&
  sameOptions(a, b);

/** Printed words of a second page before the translation they replace, and what is still translated. */
function betterText(
  text: LocalizedText,
  more: LocalizedText,
  meta: TranslationMeta,
  field: 'name' | 'description',
): { text: LocalizedText; meta: TranslationMeta } {
  const own = ownWords(text, meta, field);
  const { [field]: _before, ...others } = meta;
  const machine = machineLocales(meta, field).filter((locale) => more[locale] === undefined);
  return {
    text: { ...text, ...more, ...own },
    meta: withMachine(others, field, machine),
  };
}

/**
 * The dishes of a list by the names printed for them, so that a new one is compared with the few that can be
 * the same. Comparing each with every other took minutes for a long menu (security review of Phase 6).
 */
class KnownNames {
  private readonly ids = new Map<string, Set<string>>();

  constructor(dishes: readonly ImportDraftDish[]) {
    for (const dish of dishes) this.add(dish);
  }

  private static keys(dish: ImportDraftDish): string[] {
    return Object.entries(printedName(dish)).map(
      ([locale, text]) => `${locale}:${nameLetters(text)}`,
    );
  }

  add(dish: ImportDraftDish): void {
    for (const key of KnownNames.keys(dish)) {
      const known = this.ids.get(key);
      if (known) known.add(dish.id);
      else this.ids.set(key, new Set([dish.id]));
    }
  }

  /** IDs of the dishes that share a printed name with this one: `isSameDish` needs one. */
  like(dish: ImportDraftDish): Set<string> {
    return new Set(KnownNames.keys(dish).flatMap((key) => [...(this.ids.get(key) ?? [])]));
  }
}

const union = <T>(a: readonly T[], b: readonly T[]): T[] => {
  const known = new Set(a.map((entry) => JSON.stringify(entry)));
  return [...a, ...b.filter((entry) => !known.has(JSON.stringify(entry)))];
};

/** `more` says the same dish on another page: what the first one lacks is taken from it. */
function joined(dish: ImportDraftDish, more: ImportDraftDish): ImportDraftDish {
  const alsoOn = union(
    dish.alsoOn,
    [more.pageId].filter((page) => page !== dish.pageId),
  );
  // What the owner has seen and decided stays as it was.
  if (dish.edited || dish.decision === 'accepted') return { ...dish, alsoOn };
  const name = betterText(dish.name, more.name, dish.translationMeta, 'name');
  const description = betterText(dish.description, more.description, name.meta, 'description');
  const ingredients = dish.ingredients.length > 0 ? dish.ingredients : more.ingredients;
  // New words can name an allergen: then AI looks at the dish again.
  const sameWords =
    canonicalJson([dish.name, dish.description, dish.ingredients]) ===
    canonicalJson([name.text, description.text, ingredients]);
  return {
    ...dish,
    alsoOn,
    name: name.text,
    description: description.text,
    translationMeta: description.meta,
    options: dish.options.length > 0 ? dish.options : more.options,
    ingredients,
    diets: union(dish.diets, more.diets),
    tags: union(dish.tags, more.tags),
    spicy: dish.spicy || more.spicy,
    allergens: union(dish.allergens, more.allergens),
    suggestions: sameWords ? dish.suggestions : null,
    claims: union(dish.claims, more.claims),
    flags: union(dish.flags, more.flags),
    unsure: union(dish.unsure, more.unsure),
    secondReading: dish.secondReading ?? more.secondReading,
    menuItemId: dish.menuItemId ?? more.menuItemId,
    decision: dish.decision === 'pending' ? more.decision : dish.decision,
  };
}

// ── Pages ───────────────────────────────────────────────────────────────────────────────────

/** The draft without what was read from a page. A dish that another page prints too stays. */
function withoutPage(draft: ImportDraft, pageId: string): ImportDraft {
  const { [pageId]: _gone, ...readings } = draft.readings;
  return {
    ...draft,
    readings,
    categories: draft.categories.map((category) => ({
      ...category,
      dishes: category.dishes.flatMap((dish) => {
        const others = dish.alsoOn.filter((page) => page !== pageId);
        if (dish.pageId !== pageId) return [{ ...dish, alsoOn: others }];
        const [next, ...rest] = others;
        return next === undefined ? [] : [{ ...dish, pageId: next, alsoOn: rest }];
      }),
    })),
  };
}

function addPage(
  draft: ImportDraft,
  { id: pageId, attempt, page }: PageToMerge,
  { pageOrder, onMenu }: MergeContext,
): ImportDraft {
  const placeOf = (id: string) => pageOrder.indexOf(id);
  const place = placeOf(pageId);
  /** Where something of this page goes in a list: after everything from this page or before it. */
  const placeIn = (pages: readonly (readonly string[])[]) =>
    pages.findLastIndex((ids) => ids.some((id) => placeOf(id) <= place)) + 1;
  const categories: ImportDraftCategory[] = draft.categories.map((category) => ({
    ...category,
    dishes: [...category.dishes],
  }));
  let lastCategory: string | null = null;

  page.categories.forEach(({ names, dishes }, position) => {
    const headings = Object.values(names)
      .map(nameLetters)
      .filter((heading) => heading !== '');
    let category: ImportDraftCategory | undefined;
    if (headings.length > 0) {
      category = categories.find((one) => one.headings.some((own) => headings.includes(own)));
    } else if (position === 0) {
      // A page that begins without a heading goes on with the last category of the page before.
      const before = draft.readings[pageOrder[place - 1] ?? ''];
      category = categories.find((one) => one.id === before?.lastCategory);
    }
    if (!category) {
      category = { id: uuidv7(), name: {}, translationMeta: {}, headings: [], dishes: [] };
      categories.splice(
        placeIn(categories.map((one) => one.dishes.map((dish) => dish.pageId))),
        0,
        category,
      );
    }
    lastCategory = category.id;
    const known = category.headings;
    // A name the owner gave it stays the only one.
    const heading = ownWords(category.name, category.translationMeta, 'name');
    if (Object.values(heading).every((text) => known.includes(nameLetters(text)))) {
      const better = betterText(category.name, names, category.translationMeta, 'name');
      category.name = better.text;
      category.translationMeta = better.meta;
    }
    category.headings = union(known, headings);
    const sameNames = new KnownNames(category.dishes);
    for (const read of dishes) {
      const dish = newDish(read, pageId, onMenu);
      const like = sameNames.like(dish);
      const same =
        like.size === 0
          ? -1
          : category.dishes.findIndex((one) => like.has(one.id) && isSameDish(one, dish));
      const first = category.dishes[same];
      const kept = first ? joined(first, dish) : dish;
      if (first) category.dishes[same] = kept;
      else category.dishes.splice(placeIn(category.dishes.map((one) => [one.pageId])), 0, kept);
      sameNames.add(kept);
    }
  });
  return {
    ...draft,
    categories,
    readings: { ...draft.readings, [pageId]: { attempt, lastCategory } },
  };
}

/**
 * The draft with these readings in it: all pages the first time, and later a page that was read
 * again, whose earlier dishes go. What the owner changed on other pages stays. A reading that is in
 * the draft already is left alone, so merging twice changes nothing.
 */
export function mergePages(
  before: ImportDraft | null,
  pages: readonly PageToMerge[],
  context: MergeContext,
): ImportDraft {
  const { pageOrder, restaurant } = context;
  const start = before ?? NO_DRAFT(restaurant.currency);
  const news = pages
    .filter(({ id, attempt }) => start.readings[id]?.attempt !== attempt)
    .sort((a, b) => pageOrder.indexOf(a.id) - pageOrder.indexOf(b.id));
  const cleared = news.reduce((draft, { id }) => withoutPage(draft, id), start);
  const merged = news.reduce((draft, page) => addPage(draft, page, context), cleared);
  return settleDraft(
    {
      ...merged,
      thousandsPrinted:
        merged.thousandsPrinted ||
        news.some(({ page }) => page.priceNotes.some((note) => THOUSANDS.test(note))),
      categories: merged.categories.filter(({ dishes }) => dishes.length > 0),
    },
    restaurant,
  );
}
