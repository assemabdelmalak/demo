import { describe, expect, it } from 'vitest';

import { type LocalizedText } from '../localized-text.js';
import { dish, page } from './__fixtures__/pages.js';
import {
  categoriesToName,
  IMPORTED_OPTIONS_NAME,
  IMPORTED_SPICE_LEVEL,
  planImport,
  withMenuNow,
} from './draft-apply.js';
import {
  draftDishes,
  draftDishIssues,
  type ImportDraft,
  type ImportDraftDish,
  settleDraft,
} from './draft.js';
import { menuLookup, mergePages } from './merge.js';
import { type ImportedPage } from './page.js';

const ONE = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const RESTAURANT = { currency: 'USD', defaultLocale: 'en' } as const;

function draftOf(read: ImportedPage): ImportDraft {
  return mergePages(null, [{ id: ONE, attempt: 1, page: read }], {
    restaurant: RESTAURANT,
    pageOrder: [ONE],
    onMenu: () => null,
  });
}
/** The draft with every dish changed by `change`, accepted unless it says otherwise. */
const decided = (
  draft: ImportDraft,
  change: (one: ImportDraftDish) => Partial<ImportDraftDish> = () => ({}),
): ImportDraft => ({
  ...draft,
  categories: draft.categories.map((category) => ({
    ...category,
    dishes: category.dishes.map((one) => ({ ...one, decision: 'accepted', ...change(one) })),
  })),
});
const named = (name: LocalizedText, dishes = [dish('Hummus', '$4.50')]) =>
  decided(draftOf(page([[name, dishes]])));

describe('what an import adds to the menu (P6-T03.c, ADR-078)', () => {
  it('takes only the accepted dishes, and no category without one', () => {
    const draft = decided(
      draftOf(
        page([
          ['Mezza', [dish('Hummus', '$4.50'), dish('Labneh', '$4'), dish('Fattoush', '$6')]],
          ['Drinks', [dish('Ayran', '$2')]],
        ]),
      ),
      ({ name }) =>
        name.en === 'Labneh'
          ? { decision: 'left_out' }
          : name.en === 'Ayran'
            ? { decision: 'pending' }
            : {},
    );
    const plan = planImport(draft, []);
    expect(plan.categories.map(({ name }) => name)).toEqual([{ en: 'Mezza' }]);
    expect(plan.dishes.map(({ name, basePriceMinor }) => [name.en, basePriceMinor])).toEqual([
      ['Hummus', 450],
      ['Fattoush', 600],
    ]);
    expect(new Set(plan.dishes.map(({ categoryId }) => categoryId))).toEqual(
      new Set([plan.categories[0]?.id]),
    );
  });

  it('puts dishes in a category of the menu with the same name in some language', () => {
    const menu = [
      { id: 'grills', name: { en: 'Grills' } },
      { id: 'mezza', name: { ar: 'مازة', en: 'Starters' } },
    ];
    const plan = planImport(named({ en: 'Mezza', ar: 'مَازَة' }), menu);
    expect(plan.categories).toEqual([]);
    expect(plan.dishes[0]?.categoryId).toBe('mezza');
    // A name that only a translation made alike is no reason.
    const draft = named({ en: 'Grills', ar: 'مشاوي' });
    const [category] = draft.categories;
    if (!category) throw new Error('no category');
    const translated = {
      ...draft,
      categories: [{ ...category, translationMeta: { name: { en: 'machine' as const } } }],
    };
    const own = planImport(translated, menu);
    expect(own.categories).toEqual([
      {
        id: own.dishes[0]?.categoryId,
        name: { en: 'Grills', ar: 'مشاوي' },
        translationMeta: { name: { en: 'machine' } },
      },
    ]);
  });

  it('joins two categories of the draft that the owner gave one name', () => {
    const draft = decided(
      draftOf(
        page([
          ['', [dish('Hummus', '$4.50')]],
          ['Mezza', [dish('Labneh', '$4')]],
        ]),
      ),
    );
    const [first, second] = draft.categories;
    if (!first || !second) throw new Error('no categories');
    const plan = planImport(
      { ...draft, categories: [{ ...first, name: { en: 'mezza' } }, second] },
      [],
    );
    expect(plan.categories.map(({ name }) => name.en)).toEqual(['mezza']);
    expect(plan.dishes.map(({ name }) => name.en)).toEqual(['Hummus', 'Labneh']);
  });

  it('asks for the name of a category only when a dish of it was accepted', () => {
    const read = page([
      [{ ar: 'مشاوي' }, [dish('Taouk', '$9')]],
      ['Mezza', [dish('Hummus', '$4.50')]],
    ]);
    const all = decided(draftOf(read));
    expect(categoriesToName(all.categories, 'en').map(({ name }) => name)).toEqual([
      { ar: 'مشاوي' },
    ]);
    expect(categoriesToName(all.categories, 'ar').map(({ name }) => name)).toEqual([
      { en: 'Mezza' },
    ]);
    const without = decided(draftOf(read), ({ name }) =>
      name.en === 'Taouk' ? { decision: 'left_out' } : {},
    );
    expect(categoriesToName(without.categories, 'en')).toEqual([]);
  });

  it('keeps sizes, and the words beside a single price', () => {
    const [plain] = dish('x', '$25').prices;
    if (!plain) throw new Error('no price');
    const read = draftOf(
      page([
        [
          'Grills',
          [
            dish('Lemonade', [
              { ...plain, label: 'Small', amount: '3', minor: 300 },
              { ...plain, label: 'Large', amount: '4.50', minor: 450 },
            ]),
            dish('Lamb', [{ ...plain, label: 'the kilo' }]),
            dish('Bread', '$25'),
          ],
        ],
      ]),
    );
    const { dishes } = planImport(decided(read), []);
    expect(dishes.map(({ basePriceMinor, variants }) => [basePriceMinor, variants])).toEqual([
      [
        0,
        [
          { name: { en: 'Small' }, priceMinor: 300, isDefault: true },
          { name: { en: 'Large' }, priceMinor: 450, isDefault: false },
        ],
      ],
      [0, [{ name: { en: 'the kilo' }, priceMinor: 2_500, isDefault: true }]],
      [2_500, []],
    ]);
    // Those words are needed in the first language, or the price would lose what it is for.
    const lamb = draftDishes(read).find(({ name }) => name.en === 'Lamb');
    if (!lamb) throw new Error('no lamb');
    const arabic = {
      ...lamb,
      prices: lamb.prices.map((one) => ({ ...one, label: { ar: 'كيلو' } })),
    };
    expect(draftDishIssues(lamb, RESTAURANT)).toEqual([]);
    expect(draftDishIssues(arabic, RESTAURANT).map(({ path }) => path.join('.'))).toEqual([
      'prices.0.name.en',
    ]);
    // One accepted before the restaurant changed its first language waits again.
    const accepted = decided(read, ({ id }) => (id === lamb.id ? arabic : {}));
    const waits = draftDishes(settleDraft(accepted, RESTAURANT)).filter(
      ({ decision }) => decision === 'pending',
    );
    expect(waits.map(({ name }) => name.en)).toEqual(['Lamb']);
  });

  it('writes a dish as it was accepted, its allergens as suggestions only', () => {
    const draft = decided(
      draftOf(
        page([
          [
            'Mezza',
            [
              dish('Muhammara', '$5', {
                descriptions: { en: 'Red pepper and walnuts' },
                ingredients: ['Walnuts'],
                diets: [{ tag: 'vegan', words: '(V)' }],
                tags: ['signature'],
                spicy: true,
                allergens: [{ allergen: 'tree_nuts', status: 'contains', words: 'contains nuts' }],
                claims: ['gluten-free'],
              }),
            ],
          ],
        ]),
      ),
      () => ({
        suggestions: [
          { allergen: 'tree_nuts', status: 'may_contain', reason: { en: 'Walnuts' } },
          { allergen: 'gluten', status: 'contains', reason: { en: 'Often made with bread' } },
        ],
        translationMeta: { name: { ar: 'machine' }, variants: { ar: 'machine' }, options: {} },
      }),
    );
    const [one] = planImport(draft, []).dishes;
    expect(one).toMatchObject({
      description: { en: 'Red pepper and walnuts' },
      basePriceMinor: 500,
      variants: [],
      ingredients: [{ en: 'Walnuts' }],
      optionGroupId: null,
      dietTags: ['vegan'],
      itemTags: ['signature'],
      spiceLevel: IMPORTED_SPICE_LEVEL,
      // It has no sizes, so nothing says who wrote their names.
      translationMeta: { name: { ar: 'machine' } },
    });
    expect(
      one?.suggestions.map(({ allergen, status, source }) => [allergen, status, source]).sort(),
    ).toEqual([
      ['gluten', 'contains', 'ai'],
      ['tree_nuts', 'contains', 'import_text'],
    ]);
    // A printed claim goes nowhere: not into the text, and it is no status.
    expect(JSON.stringify(one)).not.toContain('gluten-free');
  });

  it('gives dishes with the same extras one group, and others their own', () => {
    const extras = (price: string) => [
      { name: 'Cheese', price: dish('x', price).prices[0] ?? null },
    ];
    const draft = decided(
      draftOf(
        page([
          [
            'Manakish',
            [
              dish('Zaatar', '$2', { options: extras('$1') }),
              dish('Kishk', '$3', { options: extras('$1') }),
              dish('Lahme', '$4', { options: extras('$1.50') }),
              dish('Plain', '$1'),
            ],
          ],
        ]),
      ),
    );
    const { optionGroups, dishes } = planImport(draft, []);
    expect(
      optionGroups.map(({ maxSelect, options }) => [maxSelect, options[0]?.priceDeltaMinor]),
    ).toEqual([
      [1, 100],
      [1, 150],
    ]);
    expect(optionGroups[0]?.name).toEqual(IMPORTED_OPTIONS_NAME);
    const [cheap, dear] = optionGroups.map(({ id }) => id);
    expect(dishes.map(({ optionGroupId }) => optionGroupId)).toEqual([cheap, cheap, dear, null]);
  });

  it('refuses to guess a price', () => {
    const draft = decided(draftOf(page([['Mezza', [dish('Hummus', 'market price')]]])));
    expect(() => planImport(draft, [])).toThrow(/without a price/);
  });

  it('leaves out a dish that came onto the menu meanwhile, not one the owner took in', () => {
    const draft = decided(
      draftOf(page([['Mezza', [dish('Hummus', '$4.50'), dish('Labneh', '$4')]]])),
      ({ name }) => (name.en === 'Labneh' ? { menuItemId: ONE } : {}),
    );
    const onMenu = menuLookup([
      { id: 'new', name: { en: 'Hommos' } },
      { id: 'old', name: { en: 'Labneh' } },
    ]);
    const now = withMenuNow(draft, onMenu);
    expect(draftDishes(now).map(({ menuItemId, decision }) => [menuItemId, decision])).toEqual([
      ['new', 'left_out'],
      [ONE, 'accepted'],
    ]);
    // Reading it again changes nothing more.
    expect(withMenuNow(now, onMenu)).toEqual(now);
  });
});
