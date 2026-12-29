import { type DietTag, type ItemTag } from '../enums.js';
import { type Locale } from '../i18n.js';
import { uuidv7 } from '../ids.js';
import { type LocalizedText } from '../localized-text.js';
import { nameLetters } from '../search/normalize.js';
import { ownWords, type TranslatedField, type TranslationMeta } from '../translation/meta.js';
import { type DraftAllergenHint, draftAllergenHints } from './draft-allergens.js';
import { type ImportDraft, type ImportDraftCategory, type ImportDraftDish } from './draft.js';
import { type OnMenu } from './merge.js';

/**
 * What the accepted dishes of an import's draft become on the menu (P6-T03.c, ADR-078). Pure: the API
 * writes the plan in one transaction, and the console asks the same functions what is in the way.
 */

/** "Spicy" on a paper menu does not say how much: the middle of the menu's three levels. */
export const IMPORTED_SPICE_LEVEL = 2;

/** What the extras printed under a dish are called on the menu. The owner can rename the group. */
export const IMPORTED_OPTIONS_NAME = {
  en: 'Extras',
  ar: 'إضافات',
  fr: 'Suppléments',
} as const satisfies Record<Locale, string>;

const isAccepted = ({ decision }: Pick<ImportDraftDish, 'decision'>) => decision === 'accepted';

/**
 * The draft with the menu as it is now: a dish somebody added by hand since then is left out, like one
 * that was on the menu when the pages were read (the owner's answer 8 of 2026-12-28). One the owner took
 * in although the menu had it stays.
 */
export function withMenuNow(draft: ImportDraft, onMenu: OnMenu): ImportDraft {
  return {
    ...draft,
    categories: draft.categories.map((category) => ({
      ...category,
      dishes: category.dishes.map((dish) => {
        const menuItemId = dish.menuItemId === null ? onMenu(dish.name) : null;
        return menuItemId === null ? dish : { ...dish, menuItemId, decision: 'left_out' as const };
      }),
    })),
  };
}

/** Categories with an accepted dish and no name in the restaurant's first language: name them first. */
export function categoriesToName<
  T extends Pick<ImportDraftCategory, 'name'> & { dishes: readonly { decision: string }[] },
>(categories: readonly T[], defaultLocale: Locale): T[] {
  return categories.filter(
    ({ name, dishes }) =>
      !name[defaultLocale]?.trim() && dishes.some(({ decision }) => decision === 'accepted'),
  );
}

export interface PlannedCategory {
  id: string;
  name: LocalizedText;
  translationMeta: TranslationMeta;
}

export interface PlannedOptionGroup {
  id: string;
  name: LocalizedText;
  maxSelect: number;
  translationMeta: TranslationMeta;
  options: { name: LocalizedText; priceDeltaMinor: number }[];
}

export interface PlannedDish {
  id: string;
  /** A category of the menu, or one of the plan's. */
  categoryId: string;
  name: LocalizedText;
  description: LocalizedText | null;
  /** 0 when the dish has sizes: then it is not shown or charged. */
  basePriceMinor: number;
  variants: { name: LocalizedText; priceMinor: number; isDefault: boolean }[];
  ingredients: LocalizedText[];
  optionGroupId: string | null;
  dietTags: DietTag[];
  itemTags: ItemTag[];
  spiceLevel: number | null;
  translationMeta: TranslationMeta;
  /** Suggestions for the owner to check. The dish's 14 statuses stay unknown and not chosen. */
  suggestions: DraftAllergenHint[];
}

/** New rows only: nothing that is on the menu changes. */
export interface ImportPlan {
  /** In the menu's order. */
  categories: PlannedCategory[];
  optionGroups: PlannedOptionGroup[];
  /** In the menu's order. */
  dishes: PlannedDish[];
}

/** Only the marks of these fields: a field that is not there has none. */
function marksOf(meta: TranslationMeta, fields: readonly TranslatedField[]): TranslationMeta {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const languages = meta[field];
      return languages && Object.keys(languages).length > 0 ? [[field, languages]] : [];
    }),
  );
}

const headings = (name: LocalizedText) =>
  Object.values(name)
    .map(nameLetters)
    .filter((heading) => heading !== '');

const hasWords = (text: LocalizedText) => Object.values(text).some((words) => words.trim() !== '');

function planDish(
  dish: ImportDraftDish,
  categoryId: string,
  optionGroupId: string | null,
): PlannedDish {
  // `draftDishIssues` let no dish be accepted with a price that is not known.
  const prices = dish.prices.map(({ label, minor }) => {
    if (minor === null) throw new Error(`dish ${dish.id} was accepted without a price`);
    return { label, minor };
  });
  const [single] = prices;
  // "$25 the kilo" is a size too: without its words the price would say something else.
  const sizes = prices.length > 1 || (single && hasWords(single.label)) ? prices : [];
  return {
    id: uuidv7(),
    categoryId,
    name: dish.name,
    description: hasWords(dish.description) ? dish.description : null,
    basePriceMinor: sizes.length > 0 ? 0 : (single?.minor ?? 0),
    variants: sizes.map(({ label, minor }, index) => ({
      name: label,
      priceMinor: minor,
      isDefault: index === 0,
    })),
    ingredients: dish.ingredients,
    optionGroupId,
    dietTags: dish.diets.map(({ tag }) => tag),
    itemTags: dish.tags,
    spiceLevel: dish.spicy ? IMPORTED_SPICE_LEVEL : null,
    translationMeta: marksOf(dish.translationMeta, [
      'name',
      'description',
      ...(sizes.length > 0 ? (['variants'] as const) : []),
      'ingredients',
    ]),
    suggestions: draftAllergenHints(dish),
  };
}

/**
 * The accepted dishes as new rows of the menu. They join a category of the menu that has the same name
 * in some language, and otherwise get their own; dishes with the same extras at the same prices share
 * one group. Every category with an accepted dish must have its name (`categoriesToName`).
 */
export function planImport(
  draft: ImportDraft,
  menuCategories: readonly { id: string; name: LocalizedText }[],
): ImportPlan {
  const plan: ImportPlan = { categories: [], optionGroups: [], dishes: [] };
  const groupIds = new Map<string, string>();
  const known = menuCategories.map(({ id, name }) => ({ id, headings: headings(name) }));

  const groupFor = ({ options, translationMeta }: ImportDraftDish): string | null => {
    if (options.length === 0) return null;
    const group = {
      name: { ...IMPORTED_OPTIONS_NAME },
      maxSelect: options.length,
      translationMeta: marksOf(translationMeta, ['options']),
      options: options.map(({ name, minor }) => {
        if (minor === null) throw new Error('an option was accepted without a price');
        return { name, priceDeltaMinor: minor };
      }),
    };
    const key = JSON.stringify([
      group.translationMeta,
      group.options.map(({ name, priceDeltaMinor }) => [
        Object.entries(name).sort(([a], [b]) => a.localeCompare(b)),
        priceDeltaMinor,
      ]),
    ]);
    const existing = groupIds.get(key);
    if (existing) return existing;
    const id = uuidv7();
    groupIds.set(key, id);
    plan.optionGroups.push({ id, ...group });
    return id;
  };

  for (const { name, translationMeta, dishes } of draft.categories) {
    const accepted = dishes.filter(isAccepted);
    if (accepted.length === 0) continue;
    // Two headings that only a translation made alike stay two categories.
    const own = headings(ownWords(name, translationMeta, 'name'));
    let category = known.find((one) => one.headings.some((heading) => own.includes(heading)));
    if (!category) {
      category = { id: uuidv7(), headings: own };
      known.push(category);
      plan.categories.push({
        id: category.id,
        name,
        translationMeta: marksOf(translationMeta, ['name']),
      });
    }
    for (const dish of accepted) {
      plan.dishes.push(planDish(dish, category.id, groupFor(dish)));
    }
  }
  return plan;
}
