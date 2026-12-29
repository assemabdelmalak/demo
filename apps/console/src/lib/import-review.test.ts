import { describe, expect, it } from 'vitest';

import {
  draftDishes,
  editDraft,
  type ImportDraft,
  type ImportDraftChange,
  importDraftChangeSchema,
  type ImportDraftDish,
  type ImportedDish,
  importQuestions,
  mergePages,
  parseMenuPrice,
} from '@radd/shared';

import {
  checkDraftDish,
  checkNewDish,
  dishNeeds,
  dishState,
  type DraftDishForm,
  draftDishPath,
  draftDishToForm,
  draftFieldGroup,
  missingDishForm,
  newDraftOption,
  newPrice,
  nextWaitingPage,
  pageReview,
  printedPrices,
  refusedPaths,
} from './import-review';

const ONE = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const TWO = '0199f2a4-5b6c-7d8e-9f01-000000000002';
const THREE = '0199f2a4-5b6c-7d8e-9f01-000000000003';
const RULES = { currency: 'USD', defaultLocale: 'en' } as const;

const read = (en: string, price: string, more: Partial<ImportedDish> = {}): ImportedDish => {
  const parsed = parseMenuPrice(price);
  return {
    names: { en, ar: `${en} بالعربية` },
    descriptions: {},
    prices: parsed.ok
      ? parsed.prices.map((one) => ({
          ...one,
          text: price,
          minor: one.currency === 'USD' ? Math.round(Number(one.amount) * 100) : null,
        }))
      : [],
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
  };
};
const page = (id: string, dishes: ImportedDish[], heading = 'Mezza') => ({
  id,
  attempt: 1,
  page: {
    format: 1 as const,
    handwritten: false,
    legibility: 'clear' as const,
    currency: null,
    priceNotes: [],
    categories: [{ names: { en: heading }, dishes }],
    missed: [],
    unreadLines: [],
    flags: [],
  },
});
const merge = (...pages: ReturnType<typeof page>[]) =>
  mergePages(null, pages, {
    restaurant: RULES,
    pageOrder: [ONE, TWO, THREE],
    onMenu: () => null,
  });
const change = (draft: ImportDraft, body: ImportDraftChange) =>
  editDraft(draft, importDraftChangeSchema.parse(body), {
    restaurant: RULES,
    rate: { lbpPerUsd: 89_500, step: 5_000, mode: 'nearest' },
    onMenu: () => null,
  });
const changed = (draft: ImportDraft, body: ImportDraftChange) => {
  const result = change(draft, body);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.draft;
};
const named = (draft: ImportDraft, en: string): ImportDraftDish => {
  const found = draftDishes(draft).find(({ name }) => name.en === en);
  if (!found) throw new Error(`no ${en}`);
  return found;
};
const view = (draft: ImportDraft) => ({
  categories: draft.categories,
  pages: [ONE, TWO, THREE]
    .filter((id) => id in draft.readings)
    .map((id, index) => ({
      id,
      number: index + 1,
      flags: [],
      priceNotes: [],
      missed: [],
      unreadLines: [],
    })),
});
/** The form of a dish after `edit`, checked. */
const check = (
  dish: ImportDraftDish,
  edit: (form: DraftDishForm) => void,
  accept = false,
  rules: Parameters<typeof checkDraftDish>[3]['rules'] = RULES,
) => {
  const form = draftDishToForm(dish, ONE, rules.currency);
  edit(form);
  return checkDraftDish(dish, ONE, form, { accept, rules });
};

describe('a page of the draft', () => {
  const draft = merge(
    page(ONE, [
      read('Hummus', '$4.50'),
      read('Labneh', '$4.80', { flags: ['readers_disagree'], secondReading: ['$4.00'] }),
      read('Fattoush', ''),
    ]),
    page(TWO, [read('Moutabal', '$5')]),
    page(THREE, [read('Lemonade', '$3')], 'Drinks'),
  );

  it('has its own dishes, also of a category that began on another page', () => {
    const review = pageReview(draft, TWO, RULES);
    expect(review.categories).toHaveLength(1);
    expect(review.categories[0]?.category.name.en).toBe('Mezza');
    expect(review.categories[0]?.dishes.map(({ dish }) => dish.name.en)).toEqual(['Moutabal']);
  });

  it('counts what is clear as the API does, and what needs a look', () => {
    const { counts } = pageReview(draft, ONE, RULES);
    expect(counts).toEqual({
      dishes: 3,
      waiting: 3,
      look: 2,
      clear: 1,
      accepted: 0,
      left_out: 0,
    });
    const accepted = changed(draft, { kind: 'accept_page', pageId: ONE });
    expect(pageReview(accepted, ONE, RULES).counts).toMatchObject({ accepted: 1, clear: 0 });
    expect(pageReview(accepted, TWO, RULES).counts).toMatchObject({ accepted: 0, clear: 1 });
  });

  it('goes on to the next page with a dish that waits, round to the start', () => {
    expect(nextWaitingPage(view(draft), ONE)).toBe(TWO);
    const second = changed(draft, { kind: 'accept_page', pageId: TWO });
    expect(nextWaitingPage(view(second), ONE)).toBe(THREE);
    expect(nextWaitingPage(view(second), THREE)).toBe(ONE);
    // What was left out waits for nobody.
    const without = changed(second, {
      kind: 'dish',
      dishId: named(second, 'Lemonade').id,
      decision: 'left_out',
    });
    expect(nextWaitingPage(view(without), TWO)).toBe(ONE);
    const third = changed(second, { kind: 'accept_page', pageId: THREE });
    expect(nextWaitingPage(view(third), ONE)).toBeNull();
    expect(nextWaitingPage(view(third), 'gone')).toBe(ONE);
  });

  it('says what state a dish is in', () => {
    expect(dishState(named(draft, 'Hummus'), RULES)).toBe('clear');
    expect(dishState(named(draft, 'Labneh'), RULES)).toBe('look');
    expect(dishState({ ...named(draft, 'Labneh'), decision: 'accepted' }, RULES)).toBe('accepted');
    expect(dishState({ ...named(draft, 'Labneh'), decision: 'left_out' }, RULES)).toBe('left_out');
    // No flag, and still nothing the page button may take: a name is missing.
    expect(dishState({ ...named(draft, 'Hummus'), name: { ar: 'حمّص' } }, RULES)).toBe('look');
  });
});

describe('the printed prices', () => {
  const draft = merge(page(ONE, [read('Hummus', '$4.50'), read('Kafta', '895')]));

  it('stay out of the way when the price is simply the printed one', () => {
    expect(printedPrices(named(draft, 'Hummus'), 'USD')).toEqual([]);
  });

  it('show while the price is unknown, worked out or typed', () => {
    expect(printedPrices(named(draft, 'Kafta'), 'USD')).toEqual(['895']);
    const dollars = changed(draft, { kind: 'answers', currency: 'LBP', thousands: true });
    expect(importQuestions(dollars).convert?.answer).toBeNull();
    const converted = changed(dollars, { kind: 'answers', convert: true });
    expect(named(converted, 'Kafta').prices[0]?.minor).toBe(1000);
    expect(printedPrices(named(converted, 'Kafta'), 'USD')).toEqual(['895']);
    const typed = changed(draft, {
      kind: 'dish',
      dishId: named(draft, 'Hummus').id,
      set: { prices: [{ label: null, minor: 500 }] },
    });
    expect(printedPrices(named(typed, 'Hummus'), 'USD')).toEqual(['$4.50']);
  });

  it('come with their sizes', () => {
    const { printed } = named(draft, 'Hummus');
    const sizes = ['Small', 'Large'].map((label) => ({ ...printed[0]!, label, minor: null }));
    expect(printedPrices({ printed: sizes, prices: [] }, 'USD')).toEqual([
      'Small: $4.50',
      'Large: $4.50',
    ]);
  });
});

describe('what a dish still needs', () => {
  const hummus = named(merge(page(ONE, [read('Hummus', '$4.50')])), 'Hummus');
  const price = (minor: number | null, en?: string) => ({
    label: en ? { en } : {},
    minor,
    printedIndex: null,
  });

  it('is said once each', () => {
    expect(dishNeeds(hummus, RULES)).toEqual([]);
    expect(dishNeeds({ ...hummus, name: { ar: 'حمّص' } }, RULES)).toEqual(['name']);
    expect(dishNeeds({ ...hummus, prices: [price(null)] }, RULES)).toEqual(['price']);
    expect(dishNeeds({ ...hummus, prices: [] }, RULES)).toEqual(['priceOrFree']);
    expect(dishNeeds({ ...hummus, tags: ['free'] }, RULES)).toEqual(['freePriced']);
    expect(dishNeeds({ ...hummus, prices: [price(1), price(null)] }, RULES)).toEqual([
      'price',
      'sizeName',
    ]);
    expect(
      dishNeeds(
        { ...hummus, options: [{ name: { ar: 'جبنة' }, printed: null, minor: null }] },
        RULES,
      ).sort(),
    ).toEqual(['optionName', 'optionPrice']);
    expect(dishNeeds({ ...hummus, ingredients: [{ ar: 'ملح' }] }, RULES)).toEqual([
      'ingredientName',
    ]);
  });
});

describe('the form of a dish', () => {
  const draft = merge(
    page(ONE, [
      read('Hummus', '$4.50', {
        ingredients: ['tahini'],
        diets: [{ tag: 'vegan', words: '(V)' }],
        flags: ['diet_label'],
      }),
      read('Fattoush', ''),
      read('Kafta', '895'),
    ]),
  );
  const hummus = named(draft, 'Hummus');
  const fattoush = named(draft, 'Fattoush');

  it('sends nothing when nothing was changed', () => {
    for (const dish of draftDishes(draft)) {
      expect(check(dish, () => undefined)).toEqual({ ok: true, set: undefined });
    }
  });

  it('sends only what was changed, typed in either script', () => {
    expect(
      check(hummus, (form) => {
        form.prices[0]!.price = '٥٫٢٥';
      }),
    ).toEqual({ ok: true, set: { prices: [{ label: null, minor: 525 }] } });
    expect(
      check(hummus, (form) => {
        form.description.en = 'With tahini';
        form.spicy = true;
        form.dietTags = [];
        form.categoryId = TWO;
        form.options.push({
          ...newDraftOption(),
          name: { ar: '', en: 'Meat', fr: '' },
          price: '2',
        });
        form.ingredients = [];
      }),
    ).toEqual({
      ok: true,
      set: {
        categoryId: TWO,
        description: { en: 'With tahini' },
        dietTags: [],
        spicy: true,
        options: [{ name: { en: 'Meat' }, minor: 200 }],
        ingredients: [],
      },
    });
  });

  it('can be saved for later without a price, and not accepted', () => {
    const rename = (form: DraftDishForm) => {
      form.name.en = 'Fattoush salad';
    };
    expect(check(fattoush, rename)).toMatchObject({
      ok: true,
      set: { name: { ar: expect.any(String) as string, en: 'Fattoush salad' } },
    });
    expect(check(fattoush, rename, true)).toEqual({
      ok: false,
      errors: { 'prices.0.price': 'price_required' },
    });
    expect(check(named(draft, 'Kafta'), () => undefined, true)).toEqual({
      ok: false,
      errors: { 'prices.0.price': 'empty' },
    });
  });

  it('refuses a price that is not one, at its field', () => {
    const typed = (price: string) =>
      check(hummus, (form) => {
        form.prices[0]!.price = price;
      });
    expect(typed('')).toEqual({ ok: false, errors: { 'prices.0.price': 'empty' } });
    expect(typed('four')).toEqual({ ok: false, errors: { 'prices.0.price': 'invalid' } });
    expect(typed('4.505')).toEqual({ ok: false, errors: { 'prices.0.price': 'too_precise' } });
    expect(
      check(hummus, (form) => {
        form.options.push(newDraftOption());
      }),
    ).toMatchObject({ ok: false, errors: { 'options.0.price': 'empty' } });
  });

  it('takes an empty price for a dish that is free', () => {
    const result = check(
      fattoush,
      (form) => {
        form.tags = ['free'];
      },
      true,
    );
    expect(result).toEqual({
      ok: true,
      set: { tags: ['free'], prices: [{ label: null, minor: 0 }] },
    });
  });

  it('asks for a name in the main language, for the dish and for each of several sizes', () => {
    expect(
      check(
        hummus,
        (form) => {
          form.name.en = ' ';
          form.prices.push({ ...newPrice(), price: '9' });
        },
        true,
      ),
    ).toEqual({
      ok: false,
      errors: {
        'name.en': 'custom',
        'prices.0.label.en': 'custom',
        'prices.1.label.en': 'custom',
      },
    });
    expect(
      check(hummus, (form) => {
        form.name = { ar: '', en: '', fr: '' };
      }),
    ).toMatchObject({ ok: false, errors: { 'name.en': expect.any(String) as string } });
    expect(
      check(hummus, (form) => {
        form.name.ar = 'ح'.repeat(121);
      }),
    ).toEqual({ ok: false, errors: { 'name.ar': 'too_big' } });
  });

  it('is accepted by the API whenever the form says it can be', () => {
    const edits: ((form: DraftDishForm) => void)[] = [
      () => undefined,
      (form) => {
        form.prices[0]!.price = '12';
      },
      (form) => {
        form.tags = ['free'];
      },
      (form) => {
        form.name.en = 'New name';
        form.prices = [
          { label: { ar: '', en: 'Small', fr: '' }, price: '3' },
          { label: { ar: '', en: 'Small', fr: '' }, price: '4' },
        ];
      },
      (form) => {
        form.options = [{ name: { ar: '', en: 'Cheese', fr: '' }, price: '0' }];
        form.ingredients = [{ name: { ar: 'ملح', en: '', fr: '' } }];
      },
    ];
    let accepted = 0;
    for (const dish of draftDishes(draft)) {
      for (const edit of edits) {
        const result = check(dish, edit, true);
        // What the form would have sent without its check.
        const loose = check(dish, edit, false);
        const set = result.ok ? result.set : loose.ok ? loose.set : undefined;
        if (!result.ok && !loose.ok) continue;
        const answer = change(draft, {
          kind: 'dish',
          dishId: dish.id,
          decision: 'accepted',
          checked: true,
          ...(set ? { set } : {}),
        });
        expect(answer.ok, JSON.stringify([dish.name, set])).toBe(result.ok);
        if (result.ok) accepted += 1;
      }
    }
    expect(accepted).toBeGreaterThan(4);
  });
});

describe('a dish the reading left out', () => {
  it('starts with the seen name in the language of its script, and no price', () => {
    const form = missingDishForm(ONE, 'Kibbeh / كبّة');
    expect(form.name).toEqual({ ar: 'كبّة', en: 'Kibbeh', fr: '' });
    expect(form.prices).toEqual([newPrice()]);
    expect(missingDishForm(ONE).name).toEqual({ ar: '', en: '', fr: '' });
  });

  it('needs a name and a price', () => {
    expect(checkNewDish(missingDishForm(ONE), RULES)).toEqual({
      ok: false,
      errors: { 'name.en': 'custom', 'prices.0.price': 'price_required' },
    });
    const form = missingDishForm(ONE, 'Kibbeh');
    form.prices[0]!.price = '7.5';
    expect(checkNewDish(form, RULES)).toEqual({
      ok: true,
      dish: { categoryId: ONE, name: { en: 'Kibbeh' }, prices: [{ label: null, minor: 750 }] },
    });
  });
});

describe('where a refusal shows', () => {
  it('is at the field of the form, with words for it', () => {
    for (const [path, field, group] of [
      ['name', 'name.en', 'dishName'],
      ['name.ar', 'name.ar', 'dishName'],
      ['description.en', 'description.en', 'dishDescription'],
      ['categoryId', 'categoryId', 'dishCategory'],
      ['prices', 'prices.0.price', 'price'],
      ['prices.1.minor', 'prices.1.price', 'price'],
      ['prices.1.label', 'prices.1.label.en', 'sizeName'],
      ['prices.1.label.ar', 'prices.1.label.ar', 'sizeName'],
      ['prices.1.name.ar', 'prices.1.label.ar', 'sizeName'],
      ['options.0.minor', 'options.0.price', 'price'],
      ['options.0.name', 'options.0.name.en', 'optionName'],
      ['options.0.name.ar', 'options.0.name.ar', 'optionName'],
      ['ingredients.2', 'ingredients.2.name.en', 'ingredientName'],
      ['ingredients.2.ar', 'ingredients.2.name.ar', 'ingredientName'],
      ['ingredients.2.name.en', 'ingredients.2.name.en', 'ingredientName'],
    ] as const) {
      expect(draftDishPath(path, 'en'), path).toBe(field);
      expect(draftFieldGroup(field), field).toBe(group);
    }
    expect(refusedPaths(['change.set.prices.0.minor', 'change.name', 'version'], 'en')).toEqual([
      'prices.0.price',
      'name.en',
    ]);
  });
});
