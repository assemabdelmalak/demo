import {
  CATEGORY_NAME_MAX,
  type Currency,
  dishPriceFlags,
  type ImportDishFlag,
  type ImportedDish,
  type ImportedPage,
  type ImportedPrice,
  type ImportPageFlag,
  ITEM_DESCRIPTION_MAX,
  ITEM_NAME_MAX,
  type Locale,
  type LocalizedText,
  MAX_INGREDIENTS,
  MAX_MODIFIER_OPTIONS,
  MAX_VARIANTS,
  optionPriceFlags,
  pagePriceFlags,
  parseMenuPrice,
  printedPriceMinor,
  unusualPrices,
  VARIANT_NAME_MAX,
} from '@radd/shared';

import { holdsAllergenClaim, splitAllergenClaims } from '../safety/allergen-claims.js';
import {
  cleanText,
  cutText,
  holdsAddress,
  holdsContact,
  languageOf,
  withoutContacts,
} from './clean-text.js';
import { compareReadings, likeness } from './compare-readings.js';
import {
  type DishAnswer,
  type MenuPageAnswer,
  type PriceAnswer,
  type PriceCheckAnswer,
} from './page-answer.js';

/** Words kept behind an allergen, a diet or a price: enough to find the line on the page. */
const WORDS_MAX = 200;
const LINES_MAX = 20;

export interface PageContext {
  /** What the owner said the prices are in; used only where the menu prints nothing. */
  currencyHint?: Currency | undefined;
}

const clean = (text: string) => withoutContacts(cleanText(text));
const shown = (text: string, max = WORDS_MAX) => cutText(clean(text), max).text;

/** Texts by language; two in the same language are both kept, as printed. */
function byLanguage(
  texts: readonly { lang: Locale; text: string }[],
  max: number,
  between: string,
): { texts: LocalizedText; cut: boolean } {
  const found: LocalizedText = {};
  let cut = false;
  for (const { lang, text } of texts) {
    const own = clean(text);
    if (own === '') continue;
    const language = languageOf(own, lang);
    const earlier = found[language];
    if (earlier === own) continue;
    const short = cutText(earlier ? `${earlier}${between}${own}` : own, max);
    cut ||= short.cut;
    found[language] = short.text;
  }
  return { texts: found, cut };
}

/** The size the model put beside the price and the one inside its text, once each. */
function bothLabels(beside: string | null, inside: string | null): string | null {
  if (!beside || !inside) return beside ?? inside;
  return beside.toLowerCase().includes(inside.toLowerCase()) ? beside : `${beside} ${inside}`;
}

/** A printed price as exact money, one entry for each size in it. */
function toPrices(answer: PriceAnswer, fallback: Currency | null): ImportedPrice[] {
  const text = cleanText(answer.price_text);
  const label = shown(answer.label, VARIANT_NAME_MAX) || null;
  const parsed = parseMenuPrice(text);
  const said = answer.currency === 'none' ? fallback : answer.currency;
  // A phone number is no price, and must not be kept as an unclear one.
  const marked = parsed.ok && parsed.prices.some(({ currency }) => currency !== null);
  if (!marked && holdsContact(text)) return [];
  if (!parsed.ok) {
    if (parsed.reason === 'empty') return [];
    return [
      { label, text: cutText(text, WORDS_MAX).text, amount: null, currency: said, minor: null },
    ];
  }
  return parsed.prices.map((price) => {
    const currency = price.currency ?? said;
    return {
      label: bothLabels(label, price.label),
      text,
      amount: price.amount,
      currency,
      minor: currency ? printedPriceMinor(price.amount, currency) : null,
    };
  });
}

interface BuiltDish {
  dish: ImportedDish;
  flags: Set<ImportDishFlag>;
}

function toDish(
  answer: DishAnswer,
  page: MenuPageAnswer,
  currency: Currency | null,
): BuiltDish | null {
  const flags = new Set<ImportDishFlag>();
  const names = byLanguage(answer.names, ITEM_NAME_MAX, ' / ');
  if (Object.keys(names.texts).length === 0) return null;

  // A claim leaves the description and is kept beside it, for the owner's own note.
  const claims: string[] = [];
  const descriptions = byLanguage(
    answer.descriptions.map(({ lang, text }) => {
      const split = splitAllergenClaims(clean(text));
      claims.push(...split.claims);
      return { lang, text: split.text };
    }),
    ITEM_DESCRIPTION_MAX,
    ' ',
  );
  const allergens: ImportedDish['allergens'] = [];
  for (const { allergen, says, words } of answer.allergens) {
    const printed = shown(words);
    if (printed === '') continue;
    if (says === 'without' || holdsAllergenClaim(printed)) claims.push(printed);
    else allergens.push({ allergen, status: says, words: printed });
  }
  const diets = answer.diets
    .map(({ tag, words }) => ({ tag, words: shown(words) }))
    .filter(({ words }) => words !== '');

  const prices = answer.prices.flatMap((price) => toPrices(price, currency));
  const options = answer.options
    .map((option) => {
      const [price] = toPrices({ ...option, label: '' }, currency);
      return { name: shown(option.label, ITEM_NAME_MAX), price: price ?? null };
    })
    .filter(({ name }) => name !== '');
  const ingredients = answer.ingredients
    .map((ingredient) => shown(ingredient, ITEM_NAME_MAX))
    .filter((ingredient) => ingredient !== '');

  const inOtherText = [
    ...Object.values(names.texts),
    ...options.map(({ name }) => name),
    ...prices.flatMap(({ label }) => label ?? []),
  ];
  if (claims.length > 0 || [...inOtherText, ...ingredients].some(holdsAllergenClaim)) {
    flags.add('allergen_claim');
  }
  if (diets.length > 0) flags.add('diet_label');
  if (page.handwritten || answer.handwritten) flags.add('handwritten');
  if (page.legibility === 'poor') flags.add('hard_to_read');
  if (answer.unsure.length > 0) flags.add('unsure');
  if (
    names.cut ||
    descriptions.cut ||
    prices.length > MAX_VARIANTS ||
    options.length > MAX_MODIFIER_OPTIONS ||
    ingredients.length > MAX_INGREDIENTS
  ) {
    flags.add('text_cut');
  }
  const dish: ImportedDish = {
    names: names.texts,
    descriptions: descriptions.texts,
    prices: prices.slice(0, MAX_VARIANTS),
    options: options.slice(0, MAX_MODIFIER_OPTIONS),
    ingredients: ingredients.slice(0, MAX_INGREDIENTS),
    diets,
    tags: [...new Set(answer.marks.flatMap((mark) => (mark === 'spicy' ? [] : mark)))],
    spicy: answer.marks.includes('spicy'),
    allergens,
    claims: [...new Set(claims.map((claim) => cutText(claim, WORDS_MAX).text))],
    flags: [],
    unsure: [...new Set(answer.unsure)],
    secondReading: null,
  };
  for (const flag of dishPriceFlags(dish.prices)) flags.add(flag);
  const optionPrices = dish.options.map(({ price }) => price);
  for (const flag of optionPriceFlags(dish.prices, optionPrices)) flags.add(flag);
  return { dish, flags };
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The second reader's own dishes, without the options it took for dishes. */
function missedDishes(
  extra: PriceCheckAnswer['dishes'],
  options: readonly string[],
): ImportedPage['missed'] {
  return extra
    .map(({ name, prices }) => ({
      name: shown(name, ITEM_NAME_MAX),
      price: shown(prices.join(' / ')),
    }))
    .filter(
      ({ name, price }) =>
        name !== '' &&
        price !== '' &&
        !options.some((option) => likeness(letters(option), letters(name)) > 0.8),
    )
    .slice(0, LINES_MAX);
}

/**
 * The model's answer as a proposal for the menu (ADR-077): prices become exact money, text is
 * cleaned and cut, and code decides what a person must look at. `second` is null when
 * the second reader could not be asked. Nothing in the answer can do more than fill these fields.
 */
export function toImportedPage(
  answer: MenuPageAnswer,
  second: PriceCheckAnswer | null,
  context: PageContext = {},
): ImportedPage {
  // One that saw nothing on a menu has not checked it either.
  const check = second && second.dishes.length > 0 ? second : null;
  const printed = answer.currency === 'none' ? null : answer.currency;
  const currency = printed ?? context.currencyHint ?? null;
  const unreadLines = [...answer.unread_lines];

  const categories = answer.categories.map((category) => {
    const names = byLanguage(category.names, CATEGORY_NAME_MAX, ' / ').texts;
    // "Gluten-free desserts" speaks for every dish under it.
    const claimed = Object.values(names).some(holdsAllergenClaim);
    return {
      names,
      dishes: category.dishes.flatMap((dish) => {
        const built = toDish(dish, answer, currency);
        // A price whose dish has no name is not lost.
        if (!built) unreadLines.push(...dish.prices.map((price) => price.price_text));
        else if (claimed) built.flags.add('allergen_claim');
        return built ?? [];
      }),
    };
  });
  for (const { dishes } of categories) {
    unusualPrices(dishes.map(({ dish }) => dish.prices)).forEach((unusual, index) => {
      if (unusual) dishes[index]?.flags.add('price_unusual');
    });
  }

  const all = categories.flatMap(({ dishes }) => dishes);
  let missed: ImportedPage['missed'] = [];
  if (check) {
    const compared = compareReadings(
      all.map(({ dish }) => ({ names: Object.values(dish.names), prices: dish.prices })),
      check.dishes,
    );
    compared.dishes.forEach((result, index) => {
      const built = all[index];
      if (!built || result.outcome === 'agree') return;
      if (result.outcome === 'unseen') built.flags.add('seen_once');
      else {
        built.flags.add('readers_disagree');
        built.dish.secondReading = result.read.map((text) => shown(text)).filter(Boolean);
      }
    });
    missed = missedDishes(
      compared.extra,
      all.flatMap(({ dish }) => dish.options.map(({ name }) => name)),
    );
  } else for (const { flags } of all) flags.add('not_double_checked');

  const flags: ImportPageFlag[] = pagePriceFlags(all.flatMap(({ dish }) => dish.prices));
  if (all.length === 0) flags.push('no_dishes');
  if (answer.handwritten) flags.push('handwritten');
  if (answer.legibility === 'poor') flags.push('hard_to_read');
  if (missed.length > 0) flags.push('dish_missed');
  if (!check) flags.push('not_double_checked');

  const lines = (texts: readonly string[]) =>
    texts
      .map((line) => shown(line))
      .filter((line) => line !== '' && !holdsAddress(line))
      .slice(0, LINES_MAX);
  return {
    format: 1,
    handwritten: answer.handwritten,
    legibility: answer.legibility,
    currency: printed,
    priceNotes: lines(answer.price_notes),
    categories: categories
      .filter(({ dishes }) => dishes.length > 0)
      .map(({ names, dishes }) => ({
        names,
        dishes: dishes.map((built) => ({ ...built.dish, flags: [...built.flags] })),
      })),
    missed,
    unreadLines: lines(unreadLines),
    flags,
  };
}

/** Flags that say "this was not read for sure", which a stronger model may settle. */
const UNCLEAR_FLAGS: readonly ImportDishFlag[] = [
  'price_unclear',
  'readers_disagree',
  'seen_once',
  'hard_to_read',
  'unsure',
];

/** A handwritten page, or one where more than a fifth of the dishes were not read for sure. */
export function isDifficult(page: ImportedPage, answer: MenuPageAnswer): boolean {
  const dishes = page.categories.flatMap((category) => category.dishes);
  if (dishes.length === 0) return answer.is_menu;
  const unclear = dishes.filter(({ flags }) => flags.some((flag) => UNCLEAR_FLAGS.includes(flag)));
  return page.handwritten || unclear.length * 5 > dishes.length;
}
