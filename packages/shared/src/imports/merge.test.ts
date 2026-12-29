import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../ids.js';
import { dish, page, printed } from './__fixtures__/pages.js';
import { editDraft } from './draft-edit.js';
import { draftDishes, type ImportDraft, importDraftSchema, importQuestions } from './draft.js';
import { menuLookup, mergePages } from './merge.js';
import { type ImportedPage } from './page.js';

const RESTAURANT = { currency: 'USD', defaultLocale: 'en' } as const;
const RATE = { lbpPerUsd: 89_500, step: 5_000, mode: 'nearest' } as const;
const [P1, P2, P3, P4] = Array.from({ length: 4 }, () => uuidv7()) as [
  string,
  string,
  string,
  string,
];
const ORDER = [P1, P2, P3, P4];
const NOTHING = menuLookup([]);

const merge = (
  pages: Record<string, ImportedPage>,
  before: ImportDraft | null = null,
  { attempt = 1, onMenu = NOTHING } = {},
): ImportDraft => {
  const draft = mergePages(
    before,
    Object.entries(pages).map(([id, one]) => ({ id, attempt, page: one })),
    { restaurant: RESTAURANT, pageOrder: ORDER, onMenu },
  );
  // Whatever comes out can be stored and read back.
  expect(importDraftSchema.parse(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  return draft;
};
const outline = (draft: ImportDraft) =>
  draft.categories.map(({ name, dishes }) => [
    name.en ?? name.ar ?? '',
    dishes.map((one) => one.name.en ?? one.name.ar),
  ]);
const only = (draft: ImportDraft) => {
  const [first, ...more] = draftDishes(draft);
  expect(more).toEqual([]);
  if (!first) throw new Error('no dish');
  return first;
};

describe('putting pages together (ADR-078)', () => {
  it('joins a category that goes on, and keeps the order of the pages', () => {
    const draft = merge({
      [P3]: page([['Drinks', [dish('Ayran', '$2')]]]),
      [P1]: page([
        [{ en: 'Cold Mezza', ar: 'مازة باردة' }, [dish('Hummus', '$4.50')]],
        ['Grills', [dish('Taouk', '$12')]],
      ]),
      [P2]: page([
        [{ ar: 'مَازة بارِدة' }, [dish('Moutabal', '$5')]],
        ['Salads', [dish('Fattoush', '$6')]],
      ]),
    });
    expect(outline(draft)).toEqual([
      ['Cold Mezza', ['Hummus', 'Moutabal']],
      ['Grills', ['Taouk']],
      ['Salads', ['Fattoush']],
      ['Drinks', ['Ayran']],
    ]);
  });

  it('goes on with the category before when a page begins without a heading, over two pages', () => {
    const draft = merge({
      [P1]: page([
        ['Salads', [dish('Fattoush', '$6')]],
        ['Grills', [dish('Taouk', '$12')]],
      ]),
      // Its last category is Salads, although Grills comes later in the menu.
      [P2]: page([['Salads', [dish('Tabbouleh', '$5')]]]),
      [P3]: page([['', [dish('Rocca', '$4')]]]),
      [P4]: page([['', [dish('Greek salad', '$7')]]]),
    });
    expect(outline(draft)).toEqual([
      ['Salads', ['Fattoush', 'Tabbouleh', 'Rocca', 'Greek salad']],
      ['Grills', ['Taouk']],
    ]);
  });

  it('does not guess a heading when the page before was not read', () => {
    const draft = merge({
      [P1]: page([['Grills', [dish('Taouk', '$12')]]]),
      [P3]: page([['', [dish('Ayran', '$2')]]]),
    });
    expect(outline(draft)).toEqual([
      ['Grills', ['Taouk']],
      ['', ['Ayran']],
    ]);
  });

  it('makes one of a dish printed twice, and takes what the first one lacks', () => {
    const draft = merge({
      [P1]: page([['Mezza', [dish('Hummus', '$4.50')]]]),
      [P2]: page([
        [
          'MEZZA',
          [
            dish({ en: 'hummus', ar: 'حمّص' }, [{ ...printed('4.50 $')[0]! }], {
              descriptions: { en: 'With tahini' },
              flags: ['handwritten'],
              allergens: [{ allergen: 'sesame', status: 'contains', words: 'contains sesame' }],
            }),
          ],
        ],
      ]),
    });
    expect(only(draft)).toMatchObject({
      pageId: P1,
      alsoOn: [P2],
      name: { en: 'Hummus', ar: 'حمّص' },
      description: { en: 'With tahini' },
      allergens: [{ allergen: 'sesame' }],
      // The careful side: what was odd on either page is looked at.
      flags: ['handwritten'],
    });
  });

  it.each([
    ['another price', dish('Hummus', '$5')],
    ['no price', dish('Hummus', '')],
    ['a price nobody can read', dish('Hummus', '4..5')],
    ['another size', dish('Hummus', 'Large $4.50')],
    ['another currency', dish('Hummus', '4.50 LBP')],
    ['another description', dish('Hummus', '$4.50', { descriptions: { en: 'With meat' } })],
    ['another Arabic name', dish({ en: 'Hummus', ar: 'حمص باللحمة' }, '$4.50')],
  ])('keeps both and flags them when a name comes back with %s', (_what, other) => {
    const first = dish({ en: 'Hummus', ar: 'حمص' }, '$4.50', {
      descriptions: { en: 'Chickpeas' },
    });
    const dishes = draftDishes(
      merge({ [P1]: page([['Mezza', [first]]]), [P2]: page([['Mezza', [other]]]) }),
    );
    expect(dishes).toHaveLength(2);
    for (const one of dishes) expect(one.flags).toContain('same_name');
  });

  it('flags two spellings of one name, and never joins them', () => {
    const draft = merge({
      [P1]: page([['Salads', [dish('Fattoush', '$6'), dish('Fatouch', '$6')]]]),
      [P2]: page([['Drinks', [dish('Pepsi 250ml', '$1'), dish('Pepsi 350ml', '$2')]]]),
    });
    expect(draftDishes(draft).map(({ flags }) => flags)).toEqual([
      ['same_name'],
      ['same_name'],
      [],
      [],
    ]);
  });

  it('leaves the same name in two categories alone: a cheese manakish is not a cheese sandwich', () => {
    const draft = merge({
      [P1]: page([
        ['Manakish', [dish('Cheese', '$2')]],
        ['Sandwiches', [dish('Cheese', '$2')]],
      ]),
    });
    expect(draftDishes(draft).map(({ flags }) => flags)).toEqual([[], []]);
  });

  it('marks and leaves out a dish the menu has already', () => {
    const id = uuidv7();
    const onMenu = menuLookup([{ id, name: { en: 'Fattoush', ar: 'فتوش' } }]);
    const draft = merge(
      { [P1]: page([['Salads', [dish({ ar: 'الفتّوش' }, '$6'), dish('Rocca', '$4')]]]) },
      null,
      { onMenu },
    );
    expect(draftDishes(draft).map((one) => [one.menuItemId, one.decision])).toEqual([
      [id, 'left_out'],
      [null, 'pending'],
    ]);
  });

  it('keeps words in the language of their script, and cuts what the menu cannot hold', () => {
    const draft = merge({
      [P1]: page([
        [
          'Mains',
          [
            dish({ fr: 'Poulet' }, [{ ...printed('$9')[0]!, label: 'Grand' }], {
              ingredients: ['ثوم', 'Ail', 'ail', 'x'.repeat(100)],
              options: [{ name: 'Fromage', price: null }],
            }),
          ],
        ],
      ]),
    });
    expect(only(draft)).toMatchObject({
      prices: [{ label: { fr: 'Grand' }, minor: 900, printedIndex: 0 }],
      ingredients: [{ ar: 'ثوم' }, { fr: 'Ail' }, { fr: 'x'.repeat(80) }],
      options: [{ name: { fr: 'Fromage' }, minor: 0 }],
      flags: ['text_cut'],
    });
  });
});

describe('a page that is read again (ADR-078)', () => {
  const first = {
    [P1]: page([
      ['Mezza', [dish('Hummus', '$4.50'), dish('Labneh', '$4')]],
      ['Grills', [dish('Taouk', '$12')]],
    ]),
    [P2]: page([['Mezza', [dish('Moutabal', '$5'), dish('Hummus', '$4.50')]]]),
    [P3]: page([['Drinks', [dish('Ayran', '$2')]]]),
  };

  it('changes nothing when the same reading comes twice', () => {
    const draft = merge(first);
    expect(merge(first, draft)).toEqual(draft);
  });

  it('replaces the dishes of that page and keeps everything else as the owner left it', () => {
    let draft = merge(first);
    const context = { restaurant: RESTAURANT, rate: RATE, onMenu: NOTHING };
    const edit = (change: Parameters<typeof editDraft>[1]) => {
      const result = editDraft(draft, change, context);
      if (!result.ok) throw new Error(JSON.stringify(result));
      draft = result.draft;
    };
    const id = (name: string) => draftDishes(draft).find((one) => one.name.en === name)?.id ?? '';
    const [mezza] = draft.categories;
    edit({ kind: 'category', categoryId: mezza?.id ?? '', name: { en: 'Starters' } });
    edit({
      kind: 'dish',
      dishId: id('Hummus'),
      set: { prices: [{ label: null, minor: 475 }] },
      decision: 'accepted',
    });
    edit({ kind: 'dish', dishId: id('Moutabal'), set: { description: { en: 'Smoky' } } });
    edit({ kind: 'dish', dishId: id('Labneh'), decision: 'left_out' });

    const again = page([
      ['Mezza', [dish('Labneh', '$4.25'), dish('Shanklish', '$5')]],
      ['Grills', [dish('Taouk', '$12')]],
    ]);
    const next = merge({ [P1]: again }, draft, { attempt: 2 });
    expect(outline(next)).toEqual([
      ['Starters', ['Labneh', 'Shanklish', 'Hummus', 'Moutabal']],
      ['Grills', ['Taouk']],
      ['Drinks', ['Ayran']],
    ]);
    const byName = new Map(draftDishes(next).map((one) => [one.name.en, one]));
    // Page 2 prints hummus too: the owner's price and yes stay with it.
    expect(byName.get('Hummus')).toMatchObject({
      pageId: P2,
      alsoOn: [],
      prices: [{ minor: 475 }],
      decision: 'accepted',
    });
    expect(byName.get('Moutabal')).toMatchObject({ description: { en: 'Smoky' }, edited: true });
    // Read afresh, so nothing is decided about it.
    expect(byName.get('Labneh')).toMatchObject({ prices: [{ minor: 425 }], decision: 'pending' });
    expect(next.categories[0]?.id).toBe(mezza?.id);
  });

  it('adds nothing to a dish the owner has worked on when another page prints it too', () => {
    const draft = merge({ [P1]: page([['Mezza', [dish('Hummus', '$4.50')]]]) });
    const result = editDraft(
      draft,
      { kind: 'dish', dishId: only(draft).id, set: { description: null }, decision: 'accepted' },
      { restaurant: RESTAURANT, rate: RATE, onMenu: NOTHING },
    );
    if (!result.ok) throw new Error('refused');
    const more = dish({ en: 'Hummus', ar: 'حمص' }, '$4.50', {
      descriptions: { en: 'With tahini' },
      flags: ['handwritten'],
    });
    const next = merge({ [P2]: page([['Mezza', [more]]]) }, result.draft);
    expect(only(next)).toEqual({ ...only(result.draft), alsoOn: [P2] });
  });

  it('puts a page that could not be read before in its place', () => {
    const { [P2]: late, ...rest } = first;
    const draft = merge(rest);
    expect(outline(merge({ [P2]: late! }, draft))).toEqual([
      ['Mezza', ['Hummus', 'Labneh', 'Moutabal']],
      ['Grills', ['Taouk']],
      ['Drinks', ['Ayran']],
    ]);
  });
});

describe('a menu that says "in thousands"', () => {
  it.each([
    ['Prices in thousands of L.L.', true],
    ['الأسعار بآلاف الليرات', true],
    ['الاسعار بالالف ليرة', true],
    ['Prix en milliers de L.L.', true],
    ['VAT 11% not included', false],
    ['مؤلف القائمة', false],
  ])('%s', (note, asks) => {
    const draft = merge({
      // Too few low prices to ask because of them alone.
      [P1]: page(
        [
          [
            'Mezza',
            [
              dish('Hummus', '950 LL'),
              dish('Raw meat', '900,000 LL'),
              dish('Fish', '2,500,000 LL'),
            ],
          ],
        ],
        { priceNotes: [note] },
      ),
    });
    expect(importQuestions(draft).thousands !== null).toBe(asks);
  });
});

describe('a very long menu (security review of Phase 6)', () => {
  it('is put together in moments, also without a single heading', () => {
    const pages = Array.from({ length: 10 }, () => uuidv7());
    // The first dish of every page is the same one.
    const dishesOf = (at: number) =>
      Array.from({ length: 100 }, (_, index) =>
        dish(
          index === 0 ? 'Hummus' : `Grilled dish ${String(at * 100 + index)}`,
          `$${String(5 + index)}`,
        ),
      );
    const started = performance.now();
    const draft = mergePages(
      null,
      pages.map((id, at) => ({ id, attempt: 1, page: page([['', dishesOf(at)]]) })),
      { restaurant: RESTAURANT, pageOrder: pages, onMenu: NOTHING },
    );
    expect(performance.now() - started).toBeLessThan(2_500);
    expect(draft.categories).toHaveLength(1);
    expect(draftDishes(draft)).toHaveLength(991);
    expect(draftDishes(draft)[0]?.alsoOn).toEqual(pages.slice(1));
  });
});
