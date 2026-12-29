import { type ImportDraftChange, type ImportDraftDishChanges } from '../dto/imports.js';
import { type Currency } from '../enums.js';
import { type Locale } from '../i18n.js';
import { uuidv7 } from '../ids.js';
import { type LocalizedText } from '../localized-text.js';
import { type MenuRuleIssue } from '../menu/rules.js';
import { nameLetters } from '../search/normalize.js';
import { cleanMeta, marksAfterEdit, type TranslatedField } from '../translation/meta.js';
import {
  draftDishes,
  draftDishIssues,
  IMPORT_MAX_DRAFT_DISHES,
  type ImportAnswers,
  type ImportDraft,
  type ImportDraftDish,
  type ImportRate,
  settleDraft,
} from './draft.js';
import { type OnMenu } from './merge.js';
import { type ImportDishFlag } from './page.js';

/**
 * One change of an owner to a draft (P6-T02.c, ADR-078). Pure: the API locks the import, checks the
 * version and saves the result.
 */

export interface DraftEditContext {
  restaurant: { currency: Currency; defaultLocale: Locale };
  /** The restaurant's rate now, taken when the owner says yes to converting. */
  rate: ImportRate;
  onMenu: OnMenu;
}

export type DraftEditResult =
  | { ok: true; draft: ImportDraft }
  /** The page, category or dish it names is not in the draft. */
  | { ok: false; missing: 'page' | 'category' | 'dish' }
  | { ok: false; issues: MenuRuleIssue[] };

/** What a change settles: flags that ask for exactly the look the owner just gave. */
const PRICE_TYPED: readonly ImportDishFlag[] = [
  'mixed_currency',
  'readers_disagree',
  'not_double_checked',
  'seen_once',
];

function settledBy(
  dish: ImportDraftDish,
  field: ImportDraftDish['unsure'][number],
): ImportDraftDish {
  const unsure = dish.unsure.filter((one) => one !== field);
  const flags = dish.flags.filter(
    (flag) =>
      !(field === 'price' && PRICE_TYPED.includes(flag)) &&
      !(flag === 'unsure' && unsure.length === 0),
  );
  return { ...dish, unsure, flags };
}

function changed(
  dish: ImportDraftDish,
  {
    name,
    description,
    prices,
    options,
    ingredients,
    dietTags,
    tags,
    spicy,
  }: ImportDraftDishChanges,
  onMenu: OnMenu,
): ImportDraftDish {
  const marks = (
    field: TranslatedField,
    before: readonly LocalizedText[],
    after: readonly (LocalizedText | null)[] | undefined,
  ) => (after ? marksAfterEdit(dish.translationMeta, field, before, after) : {});
  let next: ImportDraftDish = {
    ...dish,
    edited: true,
    translationMeta: cleanMeta({
      ...dish.translationMeta,
      ...marks('name', [dish.name], name && [name]),
      ...marks(
        'description',
        [dish.description],
        description === undefined ? undefined : [description],
      ),
      ...marks(
        'variants',
        dish.prices.map(({ label }) => label),
        prices?.map(({ label }) => label),
      ),
      ...marks(
        'options',
        dish.options.map((option) => option.name),
        options?.map((option) => option.name),
      ),
      ...marks('ingredients', dish.ingredients, ingredients),
    }),
  };
  if (name) next = { ...settledBy(next, 'name'), name, menuItemId: onMenu(name) };
  if (description !== undefined) {
    next = { ...settledBy(next, 'description'), description: description ?? {} };
  }
  if (prices) {
    next = {
      ...settledBy(next, 'price'),
      prices: prices.map(({ label, minor }) => ({ label: label ?? {}, minor, printedIndex: null })),
      pricesFrom: 'owner',
    };
  }
  if (options) {
    next = {
      ...settledBy(next, 'options'),
      options: options.map((option) => ({ ...option, printed: null })),
      optionsFrom: 'owner',
    };
  }
  if (ingredients) next = { ...next, ingredients };
  if (dietTags) {
    const words = new Map(dish.diets.map((diet) => [diet.tag, diet.words]));
    next = {
      ...next,
      flags: next.flags.filter((flag) => flag !== 'diet_label'),
      diets: dietTags.map((tag) => ({ tag, words: words.get(tag) ?? '' })),
    };
  }
  if (tags) next = { ...next, tags };
  if (spicy !== undefined) next = { ...next, spicy };
  return next;
}

/** The draft with one dish replaced, moved to the end of `categoryId` when that is another one. */
function withDish(draft: ImportDraft, dish: ImportDraftDish, categoryId?: string): ImportDraft {
  const moves =
    categoryId !== undefined &&
    !draft.categories.some(
      ({ id, dishes }) => id === categoryId && dishes.some((one) => one.id === dish.id),
    );
  return {
    ...draft,
    categories: draft.categories.map((category) => ({
      ...category,
      dishes: moves
        ? [
            ...category.dishes.filter(({ id }) => id !== dish.id),
            ...(category.id === categoryId ? [dish] : []),
          ]
        : category.dishes.map((one) => (one.id === dish.id ? dish : one)),
    })),
  };
}

const issue = (path: string[], code: string, message: string): DraftEditResult => ({
  ok: false,
  issues: [{ path, code, message }],
});

export function editDraft(
  before: ImportDraft,
  change: ImportDraftChange,
  { restaurant, rate, onMenu }: DraftEditContext,
): DraftEditResult {
  // What the owner saw: prices in the restaurant's currency as it is now.
  const draft = settleDraft(before, restaurant);
  const done = (next: ImportDraft): DraftEditResult => ({
    ok: true,
    draft: settleDraft(next, restaurant),
  });

  switch (change.kind) {
    case 'dish': {
      const dish = draftDishes(draft).find(({ id }) => id === change.dishId);
      if (!dish) return { ok: false, missing: 'dish' };
      const { categoryId, ...fields } = change.set ?? {};
      if (categoryId && !draft.categories.some(({ id }) => id === categoryId)) {
        return { ok: false, missing: 'category' };
      }
      const next = change.set ? changed(dish, fields, onMenu) : dish;
      const decided = { ...next, decision: change.decision ?? next.decision };
      // As it will be, before anything is said about it.
      const settled = settleDraft(
        withDish(draft, { ...decided, decision: 'pending' }, categoryId),
        restaurant,
      );
      const now = draftDishes(settled).find(({ id }) => id === dish.id) ?? decided;
      if (change.decision !== 'accepted') {
        return done(withDish(settled, { ...now, decision: decided.decision }));
      }
      const issues = draftDishIssues(now, restaurant);
      if (issues.length > 0) return { ok: false, issues };
      if (now.flags.length > 0 && change.checked !== true) {
        return issue(['checked'], 'not_checked', 'Look at what is flagged on this dish first');
      }
      return done(withDish(settled, { ...now, decision: 'accepted' }));
    }
    case 'accept_page': {
      if (!(change.pageId in draft.readings)) return { ok: false, missing: 'page' };
      const clear = (dish: ImportDraftDish) =>
        dish.pageId === change.pageId &&
        dish.decision === 'pending' &&
        dish.flags.length === 0 &&
        draftDishIssues(dish, restaurant).length === 0;
      return done({
        ...draft,
        categories: draft.categories.map((category) => ({
          ...category,
          dishes: category.dishes.map((dish) =>
            clear(dish) ? { ...dish, decision: 'accepted' as const } : dish,
          ),
        })),
      });
    }
    case 'category': {
      if (!draft.categories.some(({ id }) => id === change.categoryId)) {
        return { ok: false, missing: 'category' };
      }
      return done({
        ...draft,
        categories: draft.categories.map((category) =>
          category.id === change.categoryId
            ? {
                ...category,
                name: change.name,
                translationMeta: cleanMeta(
                  marksAfterEdit(category.translationMeta, 'name', [category.name], [change.name]),
                ),
              }
            : category,
        ),
      });
    }
    case 'answers': {
      const { currency, thousands, convert } = change;
      const answers: ImportAnswers = {
        currency: currency === undefined ? draft.answers.currency : currency,
        thousands: thousands === undefined ? draft.answers.thousands : thousands,
        convert: convert === undefined ? draft.answers.convert : convert,
      };
      // The rate of the moment the owner said yes; saying yes again takes today's.
      return done({
        ...draft,
        answers,
        rate: convert === undefined ? draft.rate : convert ? rate : null,
      });
    }
    case 'add_dish': {
      if (!(change.pageId in draft.readings)) return { ok: false, missing: 'page' };
      const category = draft.categories.find(({ id }) => id === change.categoryId);
      if (!category) return { ok: false, missing: 'category' };
      if (draftDishes(draft).length >= IMPORT_MAX_DRAFT_DISHES) {
        return issue(
          ['name'],
          'too_many_dishes',
          'This import is full; add the dish on the menu page',
        );
      }
      const dish: ImportDraftDish = {
        id: uuidv7(),
        pageId: change.pageId,
        alsoOn: [],
        name: change.name,
        description: {},
        printed: [],
        prices: change.prices.map(({ label, minor }) => ({
          label: label ?? {},
          minor,
          printedIndex: null,
        })),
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
        menuItemId: onMenu(change.name),
        decision: 'pending',
        edited: true,
        translationMeta: {},
      };
      return done({
        ...draft,
        categories: draft.categories.map((one) =>
          one === category ? { ...one, dishes: [...one.dishes, dish] } : one,
        ),
      });
    }
  }
}

/** Dishes only the second reader saw on a page, without the ones that are in the draft by now. */
export function stillMissed(
  draft: ImportDraft,
  pageId: string,
  missed: readonly { name: string; price: string }[],
): { name: string; price: string }[] {
  const names = new Set(
    draftDishes(draft)
      .filter((dish) => dish.pageId === pageId || dish.alsoOn.includes(pageId))
      .flatMap(({ name }) => Object.values(name).map(nameLetters)),
  );
  return missed.filter(
    ({ name }) => ![name, ...name.split('/')].some((one) => names.has(nameLetters(one))),
  );
}
