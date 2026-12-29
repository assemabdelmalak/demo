import { describe, expect, it } from 'vitest';

import { type AiAllergenSuggestion } from '../allergen-suggestions.js';
import { draftAllergenHints, draftDishesToCheck, withSuggestions } from './draft-allergens.js';
import { draftDishes, type ImportDraft, importDraftSchema } from './draft.js';
import { mergePages, type PageToMerge } from './merge.js';
import { type ImportedDish } from './page.js';

const read = (en: string, more: Partial<ImportedDish> = {}): ImportedDish => ({
  names: { en },
  descriptions: {},
  prices: [{ label: null, text: '$5', amount: '5', currency: 'USD', minor: 500 }],
  options: [],
  ingredients: [],
  diets: [],
  tags: [],
  spicy: false,
  allergens: [],
  claims: [],
  flags: [],
  unsure: [],
  secondReading: null,
  ...more,
});
const ONE = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const TWO = '0199f2a4-5b6c-7d8e-9f01-000000000002';
const page = (id: string, attempt: number, dishes: ImportedDish[]): PageToMerge => ({
  id,
  attempt,
  page: {
    format: 1,
    handwritten: false,
    legibility: 'clear',
    currency: 'USD',
    priceNotes: [],
    categories: [{ names: { en: 'Mezza' }, dishes }],
    missed: [],
    unreadLines: [],
    flags: [],
  },
});
const merge = (before: ImportDraft | null, ...pages: PageToMerge[]) =>
  mergePages(before, pages, {
    restaurant: { currency: 'USD', defaultLocale: 'en' },
    pageOrder: [ONE, TWO],
    onMenu: () => null,
  });
const SESAME: AiAllergenSuggestion = {
  allergen: 'sesame',
  status: 'contains',
  reason: { en: 'Usually made with tahini' },
};
const names = (draft: ImportDraft) => draftDishesToCheck(draft).map(({ name }) => name.en);
const suggestedFor = (draft: ImportDraft, answer: AiAllergenSuggestion[] = [SESAME]) =>
  withSuggestions(draft, new Map(draftDishesToCheck(draft).map(({ id }) => [id, answer])));

describe('allergen suggestions in a draft (P6-T05, ADR-080)', () => {
  const draft = merge(
    null,
    page(ONE, 1, [
      read('Hummus', { descriptions: { en: 'With tahini' }, ingredients: ['Chickpeas'] }),
      read('Fattoush'),
    ]),
  );

  it('asks about each dish once, with the words that are on the menu', () => {
    expect(draftDishesToCheck(draft)[0]).toMatchObject({
      name: { en: 'Hummus' },
      description: { en: 'With tahini' },
      ingredients: [{ en: 'Chickpeas' }],
      category: { en: 'Mezza' },
    });
    const [first] = draftDishes(draft);
    const some = withSuggestions(draft, new Map([[first?.id ?? '', []]]));
    // Nothing to suggest is an answer; a dish that was not answered is asked about again.
    expect(draftDishes(some).map(({ suggestions }) => suggestions)).toEqual([[], null]);
    expect(names(some)).toEqual(['Fattoush']);
    expect(names(suggestedFor(draft))).toEqual([]);
  });

  it('leaves out what is left out, and changes nothing else of a dish', () => {
    const out: ImportDraft = {
      ...draft,
      categories: draft.categories.map((category) => ({
        ...category,
        dishes: category.dishes.map((dish) => ({ ...dish, decision: 'left_out' as const })),
      })),
    };
    expect(names(out)).toEqual([]);
    const plain = (one: ImportDraft) =>
      draftDishes(one).map(({ suggestions: _suggestions, ...dish }) => dish);
    expect(plain(suggestedFor(draft))).toEqual(plain(draft));
  });

  it('asks again only about dishes of a page read again, or with new words from another page', () => {
    const known = suggestedFor(draft);
    expect(names(merge(known, page(TWO, 1, [read('Moutabal'), read('Fattoush')])))).toEqual([
      'Moutabal',
    ]);
    expect(
      names(merge(known, page(TWO, 1, [read('Fattoush', { descriptions: { en: 'With bread' } })]))),
    ).toEqual(['Fattoush']);
    expect(names(merge(known, page(ONE, 2, [read('Hummus')])))).toEqual(['Hummus']);
  });

  it('reads a draft from before there were suggestions', () => {
    const stored = JSON.parse(JSON.stringify(draft)) as ImportDraft;
    const old = {
      ...stored,
      suggestionFailure: undefined,
      categories: stored.categories.map((category) => ({
        ...category,
        dishes: category.dishes.map(({ suggestions: _suggestions, ...dish }) => dish),
      })),
    };
    const parsed = importDraftSchema.parse(old);
    expect(parsed.suggestionFailure).toBeNull();
    expect(names(parsed)).toEqual(['Hummus', 'Fattoush']);
  });
});

describe('what an imported dish will suggest (P6-T03.b)', () => {
  const name = { en: 'Baklava' };
  const ai = (allergen: 'tree_nuts' | 'sesame', status: 'contains' | 'may_contain') => ({
    allergen,
    status,
    reason: { en: 'Because' },
  });

  it('says each allergen once: the stricter status, and the printed words when both agree', () => {
    const hints = draftAllergenHints({
      name,
      allergens: [
        { allergen: 'tree_nuts', status: 'may_contain', words: 'may contain nuts' },
        { allergen: 'sesame', status: 'contains', words: 'سمسم' },
      ],
      suggestions: [ai('tree_nuts', 'contains'), ai('sesame', 'contains')],
    });
    expect(hints).toHaveLength(2);
    expect(hints).toContainEqual({ ...ai('tree_nuts', 'contains'), source: 'ai' });
    expect(hints).toContainEqual({
      allergen: 'sesame',
      status: 'contains',
      source: 'import_text',
      reason: { ar: 'سمسم' },
    });
  });

  it('has nothing to say when nothing is printed and AI was not asked', () => {
    expect(draftAllergenHints({ name, allergens: [], suggestions: null })).toEqual([]);
  });
});
