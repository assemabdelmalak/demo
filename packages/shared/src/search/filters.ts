import { ALLERGEN_CODES, type AllergenCode, type AllergenStatus, type DietTag } from '../enums.js';

/**
 * Menu filters on the phone (UX §6.2, ADR-054, P3-T05.b): diets, a highest price, a highest
 * spice level and "exclude allergens", run over the published menu next to the search.
 *
 * The allergen rule is ALLERGEN_SAFETY §4: a dish is a match only when the restaurant confirmed
 * it `free` of every allergen the diner excludes; a dish with any status that is not confirmed
 * (or an option whose allergen impact is not confirmed) goes in the "Not confirmed (ask staff)"
 * group; a dish that contains or may contain one of them is hidden. A match whose options add an
 * excluded allergen (confirmed) says so under its row. Only published data is read, never AI
 * text, and nothing here can turn an unconfirmed status into a match.
 */

/** The diets a diner can ask for. `alcohol` and `contains_pork` are warnings, not diets. */
export const FILTER_DIETS = [
  'vegetarian',
  'vegan',
  'pescatarian',
  'halal',
] as const satisfies readonly DietTag[];
export type FilterDiet = (typeof FILTER_DIETS)[number];

/** The spice choices: no limit (`null`), not spicy, up to one chilli, up to two. */
export const FILTER_SPICE_LEVELS = [0, 1, 2] as const;
export type FilterSpice = (typeof FILTER_SPICE_LEVELS)[number];

export interface MenuFilters {
  diets: FilterDiet[];
  /** Allergens to exclude, in `ALLERGEN_CODES` order. */
  avoid: AllergenCode[];
  /** The highest price in minor units of the base currency, or null for no limit. */
  maxPrice: number | null;
  /** The highest spice level, or null for no limit. */
  maxSpice: FilterSpice | null;
}

export const NO_FILTERS: MenuFilters = { diets: [], avoid: [], maxPrice: null, maxSpice: null };

/** What a dish says about itself for the filters, all from the published menu. */
export interface FilterFacts {
  diets: readonly DietTag[];
  /** 0 when not spicy (or not set), else 1 to 3. */
  spice: number;
  /** The cheapest way to order it in minor units: the price, or the cheapest size. */
  fromPrice: number;
  allergens: {
    /** Whether the restaurant's confirmation stands (the snapshot's `confirmedAt`). */
    confirmed: boolean;
    statuses: Partial<Record<AllergenCode, AllergenStatus>>;
  };
  /** Its option groups: `min` > 0 means the diner must pick from it. */
  groups: readonly {
    min: number;
    options: readonly { addsAllergens: readonly AllergenCode[]; addsConfirmed: boolean }[];
  }[];
}

/**
 * Where a dish stands for the excluded allergens:
 * - `match`: the dish itself is confirmed free of all of them. `everyChoiceAdds`: a choice the
 *   diner must make adds one in every option, so the row says that every choice contains
 *   something they excluded; `extrasAdd`: some other option, one the diner can leave out, adds one;
 * - `notConfirmed`: listed apart, "Not confirmed (ask staff)";
 * - `hidden`: contains or may contain one of them.
 */
export type AllergenFit =
  | { kind: 'match'; extrasAdd: boolean; everyChoiceAdds: boolean }
  | { kind: 'notConfirmed' }
  | { kind: 'hidden' };

const PLAIN_MATCH: AllergenFit = { kind: 'match', extrasAdd: false, everyChoiceAdds: false };

export function allergenFit(facts: FilterFacts, avoid: readonly AllergenCode[]): AllergenFit {
  if (avoid.length === 0) return PLAIN_MATCH;
  const { allergens, groups } = facts;
  const status = (code: AllergenCode): AllergenStatus =>
    allergens.confirmed ? (allergens.statuses[code] ?? 'unknown') : 'unknown';

  // Hidden first: a dish the restaurant says contains (or may contain) an allergen stays out
  // even when something else about it is not confirmed.
  if (avoid.some((code) => status(code) === 'contains' || status(code) === 'may_contain')) {
    return { kind: 'hidden' };
  }
  if (!allergens.confirmed || avoid.some((code) => status(code) !== 'free')) {
    return { kind: 'notConfirmed' };
  }
  // An option whose allergen impact is not confirmed could add anything (plan decision 6).
  if (groups.some((group) => group.options.some((option) => !option.addsConfirmed))) {
    return { kind: 'notConfirmed' };
  }
  const addsAvoided = (option: FilterFacts['groups'][number]['options'][number]) =>
    option.addsAllergens.some((code) => avoid.includes(code));
  // A required choice where every option adds one: the dish cannot be had without it. The owner
  // chose (2026-12-12, ADR-054) to list it with a note rather than hide it; the note is the
  // row's warning, so it must never be dropped.
  const everyChoice = (group: FilterFacts['groups'][number]) =>
    group.min > 0 && group.options.length > 0 && group.options.every((o) => addsAvoided(o));
  return {
    kind: 'match',
    everyChoiceAdds: groups.some(everyChoice),
    extrasAdd: groups.some((group) => !everyChoice(group) && group.options.some(addsAvoided)),
  };
}

/** Vegan dishes are vegetarian, and both are pescatarian; halal is only what is marked halal. */
const DIET_COVERS: Record<FilterDiet, readonly DietTag[]> = {
  vegan: ['vegan'],
  vegetarian: ['vegetarian', 'vegan'],
  pescatarian: ['pescatarian', 'vegetarian', 'vegan'],
  halal: ['halal'],
};

export function fitsDiet(facts: Pick<FilterFacts, 'diets'>, diet: FilterDiet): boolean {
  return DIET_COVERS[diet].some((tag) => facts.diets.includes(tag));
}

/** The diets worth a chip on this menu: those at least one dish fits. */
export function offeredDiets(dishes: readonly Pick<FilterFacts, 'diets'>[]): FilterDiet[] {
  return FILTER_DIETS.filter((diet) => dishes.some((dish) => fitsDiet(dish, diet)));
}

export function hasFilters(filters: MenuFilters): boolean {
  return (
    filters.diets.length > 0 ||
    filters.avoid.length > 0 ||
    filters.maxPrice !== null ||
    filters.maxSpice !== null
  );
}

export interface FilteredMenu<T> {
  /** Dishes that pass every filter (the dish itself confirmed free of the excluded allergens). */
  matches: { dish: T; extrasAdd: boolean; everyChoiceAdds: boolean }[];
  /** Dishes that pass the other filters but whose allergens are not all confirmed. */
  notConfirmed: T[];
  /** How many dishes the allergen rule hid (they contain or may contain one). */
  hidden: number;
}

/** Applies the filters, keeping the order of `dishes` (best match first, or menu order). */
export function filterMenu<T>(
  dishes: readonly T[],
  facts: (dish: T) => FilterFacts,
  filters: MenuFilters,
): FilteredMenu<T> {
  const result: FilteredMenu<T> = { matches: [], notConfirmed: [], hidden: 0 };
  for (const dish of dishes) {
    const dishFacts = facts(dish);
    if (!filters.diets.every((diet) => fitsDiet(dishFacts, diet))) continue;
    if (filters.maxPrice !== null && dishFacts.fromPrice > filters.maxPrice) continue;
    if (filters.maxSpice !== null && dishFacts.spice > filters.maxSpice) continue;
    const fit = allergenFit(dishFacts, filters.avoid);
    if (fit.kind === 'hidden') result.hidden += 1;
    else if (fit.kind === 'notConfirmed') result.notConfirmed.push(dish);
    else
      result.matches.push({ dish, extrasAdd: fit.extrasAdd, everyChoiceAdds: fit.everyChoiceAdds });
  }
  return result;
}

// ── The address ────────────────────────────────────────────────────────────────────────────

/**
 * The filters travel in the address like the search (`?q=`), so they work with no JavaScript:
 * `diet=vegan&avoid=tree_nuts&avoid=sesame&max=800&spice=1`. Anything unknown is dropped.
 */
export const FILTER_PARAMS = { diet: 'diet', avoid: 'avoid', max: 'max', spice: 'spice' } as const;

type ParamValue = string | readonly string[] | undefined;

const list = (value: ParamValue): string[] =>
  value === undefined ? [] : typeof value === 'string' ? [value] : [...value];

const isDiet = (value: string): value is FilterDiet =>
  (FILTER_DIETS as readonly string[]).includes(value);
const isAllergen = (value: string): value is AllergenCode =>
  (ALLERGEN_CODES as readonly string[]).includes(value);

/** The largest price a filter accepts: far above any dish, and safe as an integer. */
const MAX_PRICE_LIMIT = 1_000_000_000_000;

export function parseMenuFilters(params: Record<string, ParamValue>): MenuFilters {
  const diets = new Set(list(params[FILTER_PARAMS.diet]).filter(isDiet));
  const avoid = new Set(list(params[FILTER_PARAMS.avoid]).filter(isAllergen));
  const maxText = list(params[FILTER_PARAMS.max])[0]?.trim() ?? '';
  const max = /^\d{1,13}$/.test(maxText) ? Number(maxText) : null;
  const spiceText = list(params[FILTER_PARAMS.spice])[0]?.trim() ?? '';
  const spice = FILTER_SPICE_LEVELS.find((level) => String(level) === spiceText) ?? null;
  return {
    diets: FILTER_DIETS.filter((diet) => diets.has(diet)),
    avoid: ALLERGEN_CODES.filter((code) => avoid.has(code)),
    maxPrice: max !== null && max > 0 && max <= MAX_PRICE_LIMIT ? max : null,
    maxSpice: spice,
  };
}

/** The address parameters for `filters`, the opposite of `parseMenuFilters`. */
export function menuFilterParams(filters: MenuFilters): [string, string][] {
  return [
    ...filters.diets.map((diet): [string, string] => [FILTER_PARAMS.diet, diet]),
    ...filters.avoid.map((code): [string, string] => [FILTER_PARAMS.avoid, code]),
    ...(filters.maxPrice === null
      ? []
      : [[FILTER_PARAMS.max, String(filters.maxPrice)] as [string, string]]),
    ...(filters.maxSpice === null
      ? []
      : [[FILTER_PARAMS.spice, String(filters.maxSpice)] as [string, string]]),
  ];
}

// ── The price slider ──────────────────────────────────────────────────────────────────────

/** Round steps for the slider, in minor units: 1, 2, 5, 10, 20, 50, … */
function niceStep(raw: number, floor: number): number {
  const step = Math.max(1, floor);
  for (let magnitude = 1; ; magnitude *= 10) {
    for (const base of [1, 2, 5]) {
      const candidate = base * magnitude;
      if (candidate >= step && candidate >= raw) return candidate;
    }
    if (magnitude > Number.MAX_SAFE_INTEGER / 10) return step;
  }
}

/**
 * The slider's range for a menu: from the cheapest dish to the dearest, in round steps (at most
 * about 40 positions), so every position is a price a diner would say. `floor` is the smallest
 * sensible step: 50 cents for USD, the LBP rounding step for LBP. Null when every dish costs the
 * same (or there are none), when a price limit means nothing.
 */
export function priceSliderRange(
  prices: readonly number[],
  floor: number,
): { min: number; max: number; step: number } | null {
  const positive = prices.filter((price) => price > 0);
  if (positive.length === 0) return null;
  const low = Math.min(...positive);
  const high = Math.max(...positive);
  if (low === high) return null;
  const step = niceStep((high - low) / 40, floor);
  return {
    // Never 0: a limit of nothing would hide every dish but the free ones.
    min: Math.max(step, Math.floor(low / step) * step),
    max: Math.ceil(high / step) * step,
    step,
  };
}

// ── From the published menu ──────────────────────────────────────────────────────────────

/** The parts of a published dish (`MenuSnapshotContent['items'][id]`) the filters read. */
export interface FilterSnapshotItem {
  price: number;
  variants: readonly { price: number }[];
  spice: number | null;
  diets: readonly DietTag[];
  modifierGroupIds: readonly string[];
  allergens: {
    confirmedAt: string | null;
    statuses: Partial<Record<AllergenCode, AllergenStatus>>;
  };
}

/** The parts of a published option group the filters read. */
export interface FilterSnapshotGroup {
  min: number;
  options: readonly { addsAllergens: readonly AllergenCode[]; addsConfirmed: boolean }[];
}

/**
 * A published dish's filter facts. A group the snapshot does not hold counts as one option whose
 * impact is not confirmed, so a broken reference can only make a dish less of a match.
 */
export function filterFacts(
  item: FilterSnapshotItem,
  groups: Readonly<Record<string, FilterSnapshotGroup | undefined>>,
): FilterFacts {
  return {
    diets: item.diets,
    spice: Math.max(0, item.spice ?? 0),
    fromPrice:
      item.variants.length > 0
        ? Math.min(...item.variants.map((variant) => variant.price))
        : item.price,
    allergens: {
      confirmed: item.allergens.confirmedAt !== null,
      statuses: item.allergens.statuses,
    },
    groups: item.modifierGroupIds.map((id) => {
      const group = groups[id];
      return group
        ? { min: group.min, options: group.options }
        : { min: 0, options: [{ addsAllergens: [], addsConfirmed: false }] };
    }),
  };
}
