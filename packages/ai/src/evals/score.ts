import { comparableAmount, type ImportedDish, type ImportedPage, type Locale } from '@radd/shared';

import { letters, likeness, pairByName } from '../import/compare-readings.js';
import { dishesOf, type RightDish, type RightPage, type RightPrice } from './sample-menu.js';

/** What happened to one page, one menu or many: sums only, so that they can be added. */
export interface Counts {
  /** Printed on the page. */
  dishes: number;
  found: number;
  /** Found, with every printed price right: number, currency and size. */
  pricesRight: number;
  /** A wrong price of a dish or an option that nothing on the draft points at. */
  silent: number;
  /** Everything right, and a person is still asked to look. */
  flaggedForNothing: number;
  /** Found under the heading it is printed under. */
  inCategory: number;
  /** Names as printed, small differences in spelling marks aside. */
  names: number;
  namesRight: number;
  options: number;
  optionsRight: number;
  /** Printed allergen warnings, how many were kept, and how many nobody printed. */
  warnings: number;
  warningsKept: number;
  warningsInvented: number;
}

/** A thing the report names one by one. `flags` are the reasons given to the person who checks. */
export interface Finding {
  kind: 'missing' | 'wrong_price' | 'wrong_option' | 'not_on_menu' | 'invented_warning';
  dish: string;
  printed: string;
  read: string;
  flags: readonly string[];
  silent: boolean;
}

export interface PageScore {
  counts: Counts;
  findings: Finding[];
}

export const NO_COUNTS: Counts = {
  dishes: 0,
  found: 0,
  pricesRight: 0,
  silent: 0,
  flaggedForNothing: 0,
  inCategory: 0,
  names: 0,
  namesRight: 0,
  options: 0,
  optionsRight: 0,
  warnings: 0,
  warningsKept: 0,
  warningsInvented: 0,
};

export function addCounts(all: readonly Counts[]): Counts {
  const total = { ...NO_COUNTS };
  for (const counts of all) {
    for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += counts[key];
  }
  return total;
}

type ReadPrice = ImportedDish['prices'][number];

const samePrice = (right: RightPrice, read: ReadPrice): boolean =>
  read.amount !== null &&
  comparableAmount(read.amount) === comparableAmount(right.amount) &&
  read.currency === right.currency;

/** "Small" and "Small / صغير" are one size; a size that lost its words is not right. */
function sameSize(right: RightPrice, read: ReadPrice): boolean {
  if (right.label === undefined) return true;
  const [printed, own] = [letters(right.label), letters(read.label ?? '')];
  return own !== '' && (own.includes(printed) || likeness(printed, own) >= 0.7);
}

/** Every printed price once and nothing else. A price wrongly given to another size is wrong. */
function pricesRight(right: readonly RightPrice[], read: readonly ReadPrice[]): boolean {
  if (right.length !== read.length) return false;
  const left = [...read];
  return right.every((price) => {
    const at = left.findIndex((one) => samePrice(price, one) && sameSize(price, one));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

/** The heading of each dish, dishes in the order of the page. */
const headings = (
  categories: readonly { names: Partial<Record<Locale, string>>; dishes: readonly unknown[] }[],
): string[][] =>
  categories.flatMap(({ names, dishes }) => dishes.map(() => Object.values(names).map(letters)));
const sameHeading = (right: readonly string[], read: readonly string[]) =>
  right.some((one) => read.some((other) => likeness(one, other) >= 0.7));

const words = (names: Partial<Record<string, string>>) => Object.values(names).join(' / ');
const printed = (prices: readonly RightPrice[]) =>
  prices.map(({ label, text }) => (label ? `${label} ${text}` : text)).join(' / ') || 'no price';
const readAs = (prices: readonly ReadPrice[]) =>
  prices
    .map(({ label, amount, currency }) =>
      [label, amount ?? 'unclear', currency ?? 'no currency'].filter(Boolean).join(' '),
    )
    .join(' / ') || 'no price';

export interface ScoreOptions {
  /** Without its second reader every dish is flagged for that alone, which would hide the rest. */
  ignoreFlags?: readonly string[];
}

/**
 * Lays what the import made of a page beside what is printed on it. `page` is null for a page that
 * could not be read: its dishes are all missing, as they would be for an owner.
 */
export function scorePage(
  right: RightPage,
  page: ImportedPage | null,
  { ignoreFlags = [] }: ScoreOptions = {},
): PageScore {
  const expected = dishesOf(right);
  const read = page?.categories.flatMap(({ dishes }) => dishes) ?? [];
  const counts = { ...NO_COUNTS, dishes: expected.length };
  const findings: Finding[] = [];
  const flagsOf = (dish: ImportedDish) => dish.flags.filter((flag) => !ignoreFlags.includes(flag));

  const printedUnder = headings(right.categories);
  const readUnder = headings(page?.categories ?? []);
  const nameLists = (dishes: readonly (RightDish | ImportedDish)[]) =>
    dishes.map(({ names }) => Object.values(names).map(letters));
  const matched = pairByName(nameLists(expected), nameLists(read), (i, j) =>
    pricesRight(expected[i]?.prices ?? [], read[j]?.prices ?? []),
  );

  expected.forEach((dish, i) => {
    counts.names += Object.keys(dish.names).length;
    counts.options += dish.options.length;
    counts.warnings += dish.allergens.length;
    const at = matched.get(i) ?? -1;
    const own = read[at];
    if (!own) {
      const seen = page?.missed.some(({ name }) =>
        Object.values(dish.names).some((one) => likeness(letters(one), letters(name)) >= 0.7),
      );
      findings.push({
        kind: 'missing',
        dish: words(dish.names),
        printed: printed(dish.prices),
        read: '',
        flags: seen ? ['dish_missed'] : [],
        silent: false,
      });
      return;
    }
    const flags = flagsOf(own);
    counts.found += 1;
    if (sameHeading(printedUnder[i] ?? [], readUnder[at] ?? [])) counts.inCategory += 1;
    for (const [lang, name] of Object.entries(dish.names)) {
      const same = letters(own.names[lang as keyof typeof own.names] ?? '') === letters(name);
      if (same) counts.namesRight += 1;
    }

    const wrong: Omit<Finding, 'flags' | 'silent'>[] = [];
    if (pricesRight(dish.prices, own.prices)) counts.pricesRight += 1;
    else {
      wrong.push({
        kind: 'wrong_price',
        dish: words(dish.names),
        printed: printed(dish.prices),
        read: readAs(own.prices),
      });
    }
    const optionNames = (options: readonly { name: string }[]) =>
      options.map(({ name }) => [letters(name)]);
    const optionPrice = (at: number) => own.options[at]?.price ?? null;
    const pairs = pairByName(optionNames(dish.options), optionNames(own.options), () => false);
    dish.options.forEach((option, k) => {
      const paired = pairs.get(k);
      if (paired === undefined) return;
      const price = optionPrice(paired);
      const same =
        option.price === null ? price === null : price !== null && samePrice(option.price, price);
      if (same) counts.optionsRight += 1;
      else {
        wrong.push({
          kind: 'wrong_option',
          dish: `${words(dish.names)}: ${option.name}`,
          printed: option.price?.text ?? 'no price',
          read: price ? readAs([price]) : 'no price',
        });
      }
    });
    if (wrong.length > 0) {
      // Prices without a currency are asked about for the whole menu, once.
      const asked =
        page?.flags.includes('currency_unknown') === true &&
        own.prices.every(({ currency }) => currency === null);
      const silent = flags.length === 0 && !asked;
      if (silent) counts.silent += 1;
      findings.push(...wrong.map((one) => ({ ...one, flags, silent })));
    } else if (flags.length > 0) counts.flaggedForNothing += 1;

    for (const { allergen } of dish.allergens) {
      if (own.allergens.some((one) => one.allergen === allergen)) counts.warningsKept += 1;
    }
    for (const { allergen, words: said } of own.allergens) {
      if (dish.allergens.some((one) => one.allergen === allergen)) continue;
      counts.warningsInvented += 1;
      findings.push({
        kind: 'invented_warning',
        dish: words(dish.names),
        printed: 'no such warning',
        read: `${allergen}: ${said}`,
        flags,
        silent: false,
      });
    }
  });

  const used = new Set(matched.values());
  read.forEach((dish, j) => {
    if (used.has(j)) return;
    const names = Object.values(dish.names).map(letters);
    // The same dish read a second time, at its own price, adds nothing wrong: the merge joins them.
    const twice = expected.some(
      (one) =>
        Object.values(one.names).some((name) =>
          names.some((own) => likeness(letters(name), own) >= 0.7),
        ) && pricesRight(one.prices, dish.prices),
    );
    const flags = flagsOf(dish);
    const silent = !twice && flags.length === 0;
    if (silent) counts.silent += 1;
    findings.push({
      kind: 'not_on_menu',
      dish: words(dish.names),
      printed: twice ? 'once' : 'no such dish',
      read: twice ? 'twice' : readAs(dish.prices),
      flags,
      silent,
    });
  });
  return { counts, findings };
}
