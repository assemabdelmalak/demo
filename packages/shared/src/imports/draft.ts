import { z } from 'zod';

import { aiAllergenSuggestionSchema } from '../allergen-suggestions.js';
import {
  ALLERGEN_CODES,
  type Currency,
  CURRENCIES,
  DIET_TAGS,
  IMPORT_DISH_DECISIONS,
  ITEM_TAGS,
  SUGGESTED_STATUSES,
  AI_RUN_FAILURES,
} from '../enums.js';
import { type Locale } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import {
  defaultLanguageNameIssues,
  dishPriceIssues,
  dishVariantIssues,
  ingredientIssues,
  type MenuRuleIssue,
  modifierGroupIssues,
} from '../menu/rules.js';
import { lbpToUsd, toSecondary } from '../money/exchange.js';
import { comparableAmount, printedPriceMinor, thousandsAmount } from '../money/menu-price.js';
import { moneyInputValue } from '../money/money.js';
import { nameSpelling } from '../search/normalize.js';
import { ownWords, translationMetaSchema } from '../translation/meta.js';
import {
  IMPORT_DISH_FLAGS,
  IMPORT_UNSURE_FIELDS,
  type ImportDishFlag,
  type ImportedPrice,
  importedPriceSchema,
  importTextsSchema,
} from './page.js';
import { dishPriceFlags, optionPriceFlags, unusualPrices } from './price-rules.js';

/**
 * The draft menu an import ends in (P6-T02.c, ADR-078), as `import_jobs.draft` keeps it: the dishes
 * of every page, what was printed, and what the owner decided. Nothing of it is on the menu.
 *
 * What was printed never changes; a price in the restaurant's currency is worked out from it and
 * from the owner's answers, so an answer can be changed. Everything here is pure: the worker makes
 * the draft, the API changes it, and the console can ask the same functions.
 */

const draftPriceSchema = z.object({
  /** The size or portion; empty when there is one price. */
  label: importTextsSchema,
  /** In the restaurant's currency; null while nobody knows it. */
  minor: z.int().nonnegative().nullable(),
  /** Which entry of `printed` it is; null for one the owner wrote. */
  printedIndex: z.int().nonnegative().nullable(),
});
export type DraftPrice = z.infer<typeof draftPriceSchema>;

const draftOptionSchema = z.object({
  name: importTextsSchema,
  /** The extra price as printed; null when none is, or the owner wrote the option. */
  printed: importedPriceSchema.nullable(),
  minor: z.int().nonnegative().nullable(),
});

export const importDraftDishSchema = z.object({
  id: z.uuid(),
  /** The page whose picture shows it. */
  pageId: z.uuid(),
  /** Other pages that print the same dish. */
  alsoOn: z.array(z.uuid()),
  name: importTextsSchema,
  description: importTextsSchema,
  printed: z.array(importedPriceSchema),
  prices: z.array(draftPriceSchema),
  /** `menu`: worked out from what is printed. `owner`: typed, and never changed by an answer. */
  pricesFrom: z.enum(['menu', 'owner']),
  options: z.array(draftOptionSchema),
  optionsFrom: z.enum(['menu', 'owner']),
  /** Only the ones printed or typed. */
  ingredients: z.array(importTextsSchema),
  /** `words` are the printed ones; empty for a label the owner added. */
  diets: z.array(z.object({ tag: z.enum(DIET_TAGS), words: z.string() })),
  tags: z.array(z.enum(ITEM_TAGS)),
  spicy: z.boolean(),
  /** Printed mentions: suggestions, never a status (ALLERGEN_SAFETY §3). */
  allergens: z.array(
    z.object({
      allergen: z.enum(ALLERGEN_CODES),
      status: z.enum(SUGGESTED_STATUSES),
      words: z.string(),
    }),
  ),
  /**
   * What AI suggests from the name, the description and the ingredients: never a status either
   * (ADR-080). Null until it was asked; empty when it had nothing to suggest, which proves nothing.
   */
  suggestions: z.array(aiAllergenSuggestionSchema).nullable().default(null),
  /** Printed claims such as "nut-free", kept out of the description. */
  claims: z.array(z.string()),
  /** Why a person must look at it before accepting it. */
  flags: z.array(z.enum(IMPORT_DISH_FLAGS)),
  unsure: z.array(z.enum(IMPORT_UNSURE_FIELDS)),
  secondReading: z.array(z.string()).nullable(),
  /** The dish of the menu that already has this name. */
  menuItemId: z.uuid().nullable(),
  decision: z.enum(IMPORT_DISH_DECISIONS),
  /** Whether the owner changed anything of it. */
  edited: z.boolean(),
  /** Languages AI wrote and nobody changed since; `variants` are the labels of the prices (ADR-079). */
  translationMeta: translationMetaSchema.default({}),
});
export type ImportDraftDish = z.infer<typeof importDraftDishSchema>;

export const importDraftCategorySchema = z.object({
  id: z.uuid(),
  /** Empty when no heading was seen. */
  name: importTextsSchema,
  translationMeta: translationMetaSchema.default({}),
  dishes: z.array(importDraftDishSchema),
});

const answersSchema = z.object({
  /** For prices with no currency printed anywhere near them. */
  currency: z.enum(CURRENCIES).nullable(),
  /** Whether low prices in pounds leave three zeros out. */
  thousands: z.boolean().nullable(),
  /** Whether prices in the other currency are converted. */
  convert: z.boolean().nullable(),
});
export type ImportAnswers = z.infer<typeof answersSchema>;

export const importDraftSchema = z.object({
  /** Goes up when the shape changes. */
  format: z.literal(1),
  /** The restaurant's currency, which every `minor` is in. */
  currency: z.enum(CURRENCIES),
  answers: answersSchema,
  /** The restaurant's own rate when it said yes to converting: pounds per $1, and its rounding. */
  rate: z
    .object({
      lbpPerUsd: z.int().positive(),
      step: z.int().nonnegative(),
      mode: z.enum(['nearest', 'up']),
    })
    .nullable(),
  /** The menu itself says that its prices are in thousands. */
  thousandsPrinted: z.boolean(),
  /** Why the last translation stopped early or left something out (ADR-079). */
  translationFailure: z.enum(AI_RUN_FAILURES).nullable().default(null),
  /** Why AI last left out dishes when it was asked about allergens (ADR-080). */
  suggestionFailure: z.enum(AI_RUN_FAILURES).nullable().default(null),
  /** For each page in the draft, which of its readings is in it (`import_job_pages.attempts`). */
  readings: z.record(
    z.string(),
    /** `lastCategory`: where its last dishes went, for a next page that begins without a heading. */
    z.object({ attempt: z.int(), lastCategory: z.uuid().nullable() }),
  ),
  categories: z.array(
    importDraftCategorySchema.extend({
      /** Its printed headings, for the next page that continues it, whatever it is called now. */
      headings: z.array(z.string()),
    }),
  ),
});
export type ImportDraft = z.infer<typeof importDraftSchema>;
export type ImportDraftCategory = ImportDraft['categories'][number];

export type ImportRate = NonNullable<ImportDraft['rate']>;

/** Pounds under this are what "in thousands" speaks of: no dish costs so little. */
export const THOUSANDS_BELOW_LBP = 10_000;

/**
 * A draft with this many dishes takes no more by hand: each change works out and sends the whole draft, and a
 * request costs nothing (security review of Phase 6). What was read from the pages is never cut.
 */
export const IMPORT_MAX_DRAFT_DISHES = 1_000;

/** Flags worked out again whenever the draft changes; the others were seen on the page. */
const DERIVED_FLAGS: readonly ImportDishFlag[] = [
  'price_missing',
  'price_unclear',
  'price_zero',
  'price_too_high',
  'price_too_low',
  'price_unusual',
  'several_prices',
  'option_price_high',
  'option_price_unclear',
  'same_name',
];

export const draftDishes = (draft: Pick<ImportDraft, 'categories'>): ImportDraftDish[] =>
  draft.categories.flatMap(({ dishes }) => dishes);

// ── Prices ──────────────────────────────────────────────────────────────────────────────────

/** Whether "in thousands" would change this price. */
const isLow = ({ amount, currency }: ImportedPrice): boolean =>
  currency === 'LBP' &&
  amount !== null &&
  comparableAmount(amount) > 0 &&
  comparableAmount(amount) < THOUSANDS_BELOW_LBP * 100;

/** A printed price with what the owner answered about the whole menu. */
function answered(price: ImportedPrice, answers: ImportAnswers): ImportedPrice {
  const currency = price.currency ?? answers.currency;
  const known = { ...price, currency };
  const amount =
    price.amount !== null && answers.thousands === true && isLow(known)
      ? thousandsAmount(price.amount)
      : price.amount;
  const minor = amount !== null && currency ? printedPriceMinor(amount, currency) : null;
  return { ...known, amount, minor };
}

/**
 * Which of the printed prices the dish has. A menu that prints each price in both currencies says
 * one price twice: the restaurant's own currency counts. Otherwise all of them.
 */
function ownPrices(prices: readonly ImportedPrice[], base: Currency): number[] {
  const all = prices.map((_, index) => index);
  const own = all.filter((index) => prices[index]?.currency === base);
  const labels = (indexes: number[]) =>
    indexes.map((index) => prices[index]?.label?.toLowerCase() ?? '').sort();
  const other = labels(all.filter((index) => !own.includes(index)));
  const twice =
    own.length > 0 &&
    own.length === other.length &&
    prices.every(({ currency }) => currency !== null) &&
    labels(own).every((label, index) => label === other[index]);
  return twice ? own : all;
}

/** In the restaurant's currency; null while a question about it is open. */
function inBase(
  price: ImportedPrice,
  { currency: base, answers, rate }: ImportDraft,
  thousandsOpen: boolean,
): number | null {
  if (price.minor === null || price.currency === null) return null;
  if (thousandsOpen && isLow(price)) return null;
  if (price.currency === base) return price.minor;
  if (answers.convert !== true || !rate) return null;
  return base === 'LBP'
    ? toSecondary(price.minor, rate.lbpPerUsd, rate.step, rate.mode)
    : lbpToUsd(price.minor, rate.lbpPerUsd);
}

const plainLabel = (label: LocalizedText) => Object.values(label).join(' / ') || null;

/** A price as the rules on prices read it: in the restaurant's currency as soon as it is known. */
const forRules = (
  price: ImportedPrice | null,
  label: LocalizedText,
  minor: number | null,
  base: Currency,
): ImportedPrice => ({
  text: '',
  amount: null,
  currency: null,
  ...price,
  label: plainLabel(label),
  minor: price?.minor ?? null,
  ...(minor === null ? {} : { amount: moneyInputValue(minor, base), currency: base, minor }),
});

const ARABIC = /\p{Script=Arabic}/u;

/** A printed word as text in a language: its script says which, and then the dish's own name. */
export function printedText(text: string, name: LocalizedText): LocalizedText {
  if (ARABIC.test(text)) return { ar: text };
  return name.fr !== undefined && name.en === undefined ? { fr: text } : { en: text };
}

interface Settled {
  dish: ImportDraftDish;
  /** What the rules on prices look at. */
  prices: ImportedPrice[];
  options: (ImportedPrice | null)[];
}

function settleDish(
  dish: ImportDraftDish,
  draft: ImportDraft,
  thousandsOpen: boolean,
  baseChanged: boolean,
): Settled {
  const base = draft.currency;
  // What the owner typed was in the currency the restaurant had then: it has to be typed again.
  const typed = <T extends { minor: number | null }>(list: T[]) =>
    baseChanged ? list.map((entry) => ({ ...entry, minor: null })) : list;
  const printed = dish.printed.map((price) => answered(price, draft.answers));
  const prices =
    dish.pricesFrom === 'owner'
      ? typed(dish.prices)
      : ownPrices(printed, base).flatMap((index): DraftPrice[] => {
          const price = printed[index];
          if (!price) return [];
          const earlier = dish.prices.find(({ printedIndex }) => printedIndex === index);
          return [
            {
              label: earlier?.label ?? (price.label ? printedText(price.label, dish.name) : {}),
              minor: inBase(price, draft, thousandsOpen),
              printedIndex: index,
            },
          ];
        });
  const extras = dish.options.map(({ printed: price }) => price && answered(price, draft.answers));
  const options =
    dish.optionsFrom === 'owner'
      ? typed(dish.options)
      : dish.options.map((option, index) => {
          const price = extras[index];
          // An option printed without a price costs nothing more.
          return { ...option, minor: price ? inBase(price, draft, thousandsOpen) : 0 };
        });
  return {
    dish: { ...dish, prices, options },
    prices: prices.map(({ label, minor, printedIndex }) =>
      forRules(printed[printedIndex ?? -1] ?? null, label, minor, base),
    ),
    options: options.map(({ minor }, index) => {
      const price = extras[index] ?? null;
      return price || minor ? forRules(price, {}, minor, base) : null;
    }),
  };
}

/** Names two dishes share in some language they are printed in, however they are spelled. */
function shareName(dishes: readonly ImportDraftDish[]): Set<string> {
  const seen = new Map<string, string[]>();
  for (const { id, name, decision, translationMeta } of dishes) {
    if (decision === 'left_out') continue;
    const spellings = new Set(
      // Two names that a translation made alike are no reason to look at either.
      Object.entries(ownWords(name, translationMeta, 'name')).map(
        ([locale, text]) => `${locale}:${nameSpelling(text)}`,
      ),
    );
    for (const spelling of spellings) seen.set(spelling, [...(seen.get(spelling) ?? []), id]);
  }
  return new Set([...seen.values()].flatMap((ids) => (ids.length > 1 ? ids : [])));
}

const moneyOf = ({ prices, options }: ImportDraftDish) =>
  JSON.stringify([prices.map(({ minor }) => minor), options.map(({ minor }) => minor)]);

/**
 * Works out everything that follows from the rest: prices in the restaurant's currency, the flags on
 * them, and dishes that share a name. A dish that was accepted at another price, or that cannot be
 * accepted any more, waits for the owner again. Call it after every change.
 */
export function settleDraft(
  before: ImportDraft,
  restaurant: { currency: Currency; defaultLocale: Locale },
): ImportDraft {
  const baseChanged = before.currency !== restaurant.currency;
  const draft: ImportDraft = {
    ...before,
    currency: restaurant.currency,
    // A yes was to converting into the other currency.
    ...(baseChanged ? { answers: { ...before.answers, convert: null }, rate: null } : {}),
  };
  const thousandsOpen = draft.answers.thousands === null && asksThousands(draft);
  return {
    ...draft,
    categories: draft.categories.map((category) => {
      const settled = category.dishes.map((dish) =>
        settleDish(dish, draft, thousandsOpen, baseChanged),
      );
      const unusual = unusualPrices(settled.map(({ prices }) => prices));
      const shared = shareName(category.dishes);
      return {
        ...category,
        dishes: settled.map(({ dish, prices, options }, index) => {
          const flags = new Set(dish.flags.filter((flag) => !DERIVED_FLAGS.includes(flag)));
          // A price the owner typed is the owner's: nothing is odd about it.
          if (dish.pricesFrom === 'menu') {
            for (const flag of dishPriceFlags(prices)) flags.add(flag);
            if (unusual[index]) flags.add('price_unusual');
          }
          if (dish.optionsFrom === 'menu') {
            for (const flag of optionPriceFlags(prices, options)) flags.add(flag);
          }
          if (shared.has(dish.id)) flags.add('same_name');
          const now = { ...dish, flags: IMPORT_DISH_FLAGS.filter((flag) => flags.has(flag)) };
          const standing =
            now.decision !== 'accepted' ||
            (moneyOf(now) === moneyOf(category.dishes[index] ?? now) &&
              draftDishIssues(now, restaurant).length === 0);
          return standing ? now : { ...now, decision: 'pending' as const };
        }),
      };
    }),
  };
}

// ── Questions about the whole menu ──────────────────────────────────────────────────────────

/** The prices that still come from the menu, options included, with the currency answered. */
function openPrices(draft: ImportDraft, answers: ImportAnswers): ImportedPrice[] {
  return draftDishes(draft).flatMap((dish) => {
    const printed = dish.printed.map((price) => answered(price, answers));
    const options = dish.options.flatMap((option) => option.printed ?? []);
    return [
      ...(dish.pricesFrom === 'menu'
        ? ownPrices(printed, draft.currency).flatMap((index) => printed[index] ?? [])
        : []),
      ...(dish.optionsFrom === 'menu' ? options.map((price) => answered(price, answers)) : []),
    ];
  });
}

/** Whether low prices in pounds may leave three zeros out: most do on some page, or it is printed. */
function asksThousands(draft: ImportDraft): boolean {
  const answers = { ...draft.answers, thousands: null };
  if (!openPrices(draft, answers).some(isLow)) return false;
  if (draft.thousandsPrinted) return true;
  const pages = new Map<string, ImportedPrice[]>();
  for (const { pageId, printed } of draftDishes(draft)) {
    const prices = printed.map((price) => answered(price, answers));
    const known = pages.get(pageId);
    if (known) known.push(...prices);
    else pages.set(pageId, prices);
  }
  return [...pages.values()].some((prices) => {
    const pounds = prices.filter(({ amount, currency }) => amount !== null && currency === 'LBP');
    return pounds.filter(isLow).length * 2 > pounds.length;
  });
}

export interface ImportQuestions {
  /** "Which currency are these prices in?" */
  currency: { prices: number; answer: Currency | null } | null;
  /** "Are these prices in thousands of pounds?" */
  thousands: { prices: number; answer: boolean | null } | null;
  /** "Convert these prices at your rate?" */
  convert: { prices: number; from: Currency; answer: boolean | null } | null;
}

/** What to ask once for the whole menu. An answered one stays, so that it can be changed. */
export function importQuestions(draft: ImportDraft): ImportQuestions {
  const readable = (prices: ImportedPrice[]) => prices.filter(({ amount }) => amount !== null);
  const bare = readable(openPrices(draft, { ...draft.answers, currency: null })).filter(
    ({ currency, amount }) => currency === null && comparableAmount(amount ?? '0') > 0,
  );
  const low = openPrices(draft, { ...draft.answers, thousands: null }).filter(isLow);
  const foreign = readable(openPrices(draft, draft.answers)).filter(
    ({ currency }) => currency !== null && currency !== draft.currency,
  );
  return {
    currency: bare.length > 0 ? { prices: bare.length, answer: draft.answers.currency } : null,
    thousands: asksThousands(draft)
      ? { prices: low.length, answer: draft.answers.thousands }
      : null,
    convert:
      foreign.length > 0
        ? {
            prices: foreign.length,
            from: draft.currency === 'USD' ? 'LBP' : 'USD',
            answer: draft.answers.convert,
          }
        : null,
  };
}

// ── What stops a dish ───────────────────────────────────────────────────────────────────────

/**
 * What a dish needs before it can be accepted: the menu's own rules (ADR-038), and a price that is
 * known. A flag is not an issue: it asks for a look, not for a change.
 */
export function draftDishIssues(
  dish: ImportDraftDish,
  { currency, defaultLocale }: { currency: Currency; defaultLocale: Locale },
): MenuRuleIssue[] {
  const unknown = (path: string, prices: readonly { minor: number | null }[]) =>
    prices.flatMap(({ minor }, index) =>
      minor === null
        ? [
            {
              path: [path, String(index), 'minor'],
              code: 'price_unknown',
              message: 'Enter a price',
            },
          ]
        : [],
    );
  const issues: MenuRuleIssue[] = [
    ...defaultLanguageNameIssues(dish.name, defaultLocale),
    ...unknown('prices', dish.prices),
    ...unknown('options', dish.options),
  ];
  // Sizes as the menu keeps them. One price is the dish's own, unless the menu says what it is for
  // ("the kilo"): then it is its only size, and those words need the first language too.
  const [only] = dish.prices;
  const variants =
    dish.prices.length < 2 && !Object.values(only?.label ?? {}).some((words) => words.trim())
      ? []
      : dish.prices.map(({ label, minor }, index) => ({
          name: label,
          priceMinor: minor ?? 1,
          isDefault: index === 0,
        }));
  const single = dish.prices[0];
  const inDraft: Record<string, string> = {
    variants: 'prices',
    priceMinor: 'minor',
    basePriceMinor: 'prices',
    priceDeltaMinor: 'minor',
  };
  const rules = [
    ...dishPriceIssues(
      { basePriceMinor: single ? (single.minor ?? 1) : 0, itemTags: dish.tags, variants },
      currency,
    ),
    ...dishVariantIssues(variants, defaultLocale),
    ...ingredientIssues(
      dish.ingredients.map((name) => ({ name })),
      defaultLocale,
    ),
    ...(dish.options.length === 0
      ? []
      : modifierGroupIssues(
          {
            name: { [defaultLocale]: '-' },
            minSelect: 0,
            maxSelect: dish.options.length,
            options: dish.options.map(({ name, minor }) => ({
              name,
              priceDeltaMinor: minor ?? 0,
              isDefault: false,
            })),
          },
          defaultLocale,
          currency,
        )),
  ];
  return [
    ...issues,
    ...rules.map((issue) => ({ ...issue, path: issue.path.map((part) => inDraft[part] ?? part) })),
  ];
}
