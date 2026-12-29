import { type FieldValues, type ResolverOptions } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import { type AssetView, DIET_TAGS, ITEM_TAGS } from '@radd/shared';

import {
  allergenChanges,
  applyBulk,
  assetImage,
  basisChanges,
  basisDiffers,
  chooseDefaultVariant,
  descriptionChanged,
  dishCreateBody,
  type DishForm,
  type DishInput,
  dishPatch,
  dishPath,
  dishPriceRange,
  dishResolver,
  dishesByCategory,
  dishTabOf,
  dishToForm,
  type MenuItem,
  missingNameLocales,
  newIngredient,
  newVariant,
  quickEditLocale,
  quickEditPatch,
  removeVariant,
  replaceCategoryDishes,
  switchPricing,
  toggleTag,
  upsertDish,
} from './menu-items';

const CATEGORY = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
const OTHER_CATEGORY = '0199f2a4-5b6c-7d8e-9f01-23456789abc0';
const STATION = '0199f2a4-5b6c-7d8e-9f01-23456789abcf';
const ASSET = '0199f2a4-5b6c-7d8e-9f01-23456789ab01';
const SMALL = '0199f2a4-5b6c-7d8e-9f01-23456789aa01';
const LARGE = '0199f2a4-5b6c-7d8e-9f01-23456789aa02';

function dish(overrides: Partial<MenuItem> = {}): MenuItem {
  return {
    id: '0199f2a4-5b6c-7d8e-9f01-23456789ab00',
    restaurantId: '0199f2a4-5b6c-7d8e-9f01-23456789abce',
    categoryId: CATEGORY,
    name: { en: 'Hummus', ar: 'حمص' },
    description: { en: 'Chickpeas and tahini' },
    translationMeta: {},
    position: 0,
    basePriceMinor: 650,
    variants: [],
    imageAssetId: null,
    image: null,
    isAvailable: true,
    isVisible: true,
    availabilitySchedule: null,
    spiceLevel: null,
    calories: 320,
    prepMinutes: null,
    dietTags: ['vegan', 'vegetarian'],
    itemTags: ['popular'],
    kitchenStationId: null,
    ingredients: [],
    modifierGroupIds: [],
    allergensConfirmedAt: '2026-12-01T10:00:00.000Z',
    allergensNeedReview: false,
    allergensLastConfirmedAt: '2026-12-01T10:00:00.000Z',
    contentVersion: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

const sized = dish({
  basePriceMinor: 0,
  variants: [
    { id: LARGE, name: { en: 'Large' }, priceMinor: 900, position: 1, isDefault: false },
    { id: SMALL, name: { en: 'Small' }, priceMinor: 500, position: 0, isDefault: true },
  ],
});

function options<F extends FieldValues>(): ResolverOptions<F> {
  return { fields: {}, shouldUseNativeValidation: false };
}

/** The error types a resolver sets, by dotted path; the values it passes on when valid. */
async function resolve(
  values: DishForm,
  {
    defaultLocale = 'en',
    currency = 'USD',
  }: { defaultLocale?: 'en' | 'ar' | 'fr'; currency?: 'USD' | 'LBP' } = {},
): Promise<{ errors: Record<string, string>; values: DishInput }> {
  const result = (await dishResolver(defaultLocale, currency)(
    values,
    undefined,
    options<DishForm>(),
  )) as { errors: Record<string, unknown>; values: DishInput };
  const found: Record<string, string> = {};
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object') return;
    const { type } = node as { type?: unknown };
    if (typeof type === 'string') found[path] = type;
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'ref' && key !== 'type' && key !== 'message') {
        walk(child, path ? `${path}.${key}` : key);
      }
    }
  };
  walk(result.errors, '');
  return { errors: found, values: result.values };
}

function newDish(overrides: Partial<DishForm> = {}): DishForm {
  return { ...dishToForm(null, CATEGORY, 'USD'), ...overrides };
}

const named = { en: 'Fattoush', ar: '', fr: '' };

describe('the dish form', () => {
  it('starts a new dish in its category, visible, with one empty price', () => {
    expect(dishToForm(null, CATEGORY, 'USD')).toEqual({
      categoryId: CATEGORY,
      name: { en: '', ar: '', fr: '' },
      description: { en: '', ar: '', fr: '' },
      price: '',
      hasSizes: false,
      variants: [],
      image: null,
      isVisible: true,
      limited: false,
      windows: [],
      spiceLevel: '',
      calories: '',
      prepMinutes: '',
      dietTags: [],
      itemTags: [],
      kitchenStationId: '',
      ingredients: [],
      modifierGroupIds: [],
    });
  });

  it('shows a dish as typed text: prices in its currency, sizes in menu order', () => {
    const form = dishToForm(dish(), CATEGORY, 'USD');
    expect(form).toMatchObject({ price: '6.50', calories: '320', spiceLevel: '', hasSizes: false });
    expect(dishToForm(dish({ basePriceMinor: 580_000 }), CATEGORY, 'LBP').price).toBe('580000');
    const withSizes = dishToForm(sized, CATEGORY, 'USD');
    expect(withSizes.hasSizes).toBe(true);
    expect(withSizes.price).toBe('');
    expect(withSizes.variants).toEqual([
      { variantId: SMALL, name: { en: 'Small', ar: '', fr: '' }, price: '5.00', isDefault: true },
      { variantId: LARGE, name: { en: 'Large', ar: '', fr: '' }, price: '9.00', isDefault: false },
    ]);
    expect(dishToForm(dish({ spiceLevel: 0 }), CATEGORY, 'USD').spiceLevel).toBe('0');
  });

  it('carries the price over when sizes are turned on and off', () => {
    const on = switchPricing(newDish({ price: '6.50' }), true);
    expect(on).toEqual({ hasSizes: true, variants: [newVariant('6.50', true)] });
    const kept = newDish({ hasSizes: true, variants: [newVariant('4', false)] });
    expect(switchPricing(kept, true)).toEqual({ hasSizes: true });
    const off = newDish({
      hasSizes: true,
      variants: [newVariant('4', false), newVariant('7', true)],
    });
    expect(switchPricing(off, false)).toEqual({ hasSizes: false, price: '7' });
    expect(switchPricing({ ...off, price: '3' }, false)).toEqual({ hasSizes: false });
  });

  it('keeps exactly one default size when one is chosen or removed', () => {
    const rows = [newVariant('1', true), newVariant('2'), newVariant('3')];
    expect(chooseDefaultVariant(rows, 2).map((row) => row.isDefault)).toEqual([false, false, true]);
    expect(removeVariant(rows, 0).map((row) => row.isDefault)).toEqual([true, false]);
    expect(removeVariant(rows, 1).map((row) => row.isDefault)).toEqual([true, false]);
    expect(removeVariant([newVariant('1', true)], 0)).toEqual([]);
  });

  it('toggles tags in the order the menu lists them', () => {
    expect(toggleTag(['popular'], 'new', ITEM_TAGS)).toEqual(['new', 'popular']);
    expect(toggleTag(['new', 'popular'], 'new', ITEM_TAGS)).toEqual(['popular']);
    expect(toggleTag([], 'halal', DIET_TAGS)).toEqual(['halal']);
  });
});

describe('checking a dish', () => {
  it('passes a named dish with a price, prices as whole cents', async () => {
    const { errors, values } = await resolve(newDish({ name: named, price: '6.5' }));
    expect(errors).toEqual({});
    expect(values).toMatchObject({ basePriceMinor: 650, variants: [], description: null });
    expect(values).not.toHaveProperty('isAvailable');
  });

  it('reads prices typed with Arabic digits and separators', async () => {
    const usd = await resolve(newDish({ name: named, price: '٦٫٥٠' }));
    expect(usd.values.basePriceMinor).toBe(650);
    const lbp = await resolve(newDish({ name: named, price: '٥٨٠٬٠٠٠' }), { currency: 'LBP' });
    expect(lbp.values.basePriceMinor).toBe(580_000);
  });

  it('says why a typed price is not one', async () => {
    const cases: [string, 'USD' | 'LBP', string][] = [
      ['', 'USD', 'empty'],
      ['six', 'USD', 'invalid'],
      ['6.505', 'USD', 'too_precise'],
      ['580.000', 'LBP', 'too_precise'],
      ['-2', 'USD', 'negative'],
      ['100000.01', 'USD', 'too_large'],
    ];
    for (const [price, currency, code] of cases) {
      const { errors } = await resolve(newDish({ name: named, price }), { currency });
      expect(errors, price).toEqual({ price: code });
    }
  });

  it('asks for a price above 0 unless the dish is tagged free, and 0 when it is', async () => {
    expect((await resolve(newDish({ name: named, price: '0' }))).errors).toEqual({
      price: 'price_required',
    });
    const free = await resolve(newDish({ name: named, price: '', itemTags: ['free'] }));
    expect(free.errors).toEqual({});
    expect(free.values.basePriceMinor).toBe(0);
    expect(
      (await resolve(newDish({ name: named, price: '1', itemTags: ['free'] }))).errors,
    ).toEqual({ price: 'free_priced' });
  });

  it("asks for the name in the restaurant's default language", async () => {
    const english = await resolve(newDish({ name: named, price: '5' }), { defaultLocale: 'ar' });
    expect(english.errors).toEqual({ 'name.ar': 'custom' });
    const none = await resolve(newDish({ price: '5' }));
    expect(none.errors).toEqual({ 'name.en': 'custom' });
  });

  it('checks sizes: their prices, names, one default, at least one', async () => {
    const sizes = (variants: DishForm['variants']) =>
      newDish({ name: named, hasSizes: true, price: 'ignored', variants });
    const small = { ...newVariant('5', true), name: { en: 'Small', ar: '', fr: '' } };
    const large = { ...newVariant('9'), name: { en: 'Large', ar: 'كبير', fr: '' } };

    const ok = await resolve(sizes([small, large]));
    expect(ok.errors).toEqual({});
    expect(ok.values).not.toHaveProperty('basePriceMinor');
    expect(ok.values.variants).toEqual([
      { name: { en: 'Small' }, priceMinor: 500, isDefault: true },
      { name: { en: 'Large', ar: 'كبير' }, priceMinor: 900, isDefault: false },
    ]);

    expect((await resolve(sizes([]))).errors).toEqual({ variants: 'too_small' });
    expect((await resolve(sizes([small, { ...large, price: '9.999' }]))).errors).toEqual({
      'variants.1.price': 'too_precise',
    });
    expect((await resolve(sizes([small, { ...large, price: '0' }]))).errors).toEqual({
      'variants.1.price': 'price_required',
    });
    const twin = { ...large, name: { en: 'small', ar: '', fr: '' } };
    expect((await resolve(sizes([small, twin]))).errors).toEqual({
      'variants.1.name.en': 'duplicate_name',
    });
    const nameless = { ...large, name: { en: '', ar: 'كبير', fr: '' } };
    expect((await resolve(sizes([small, nameless]))).errors).toEqual({
      'variants.1.name.en': 'custom',
    });
    const noDefault = await resolve(sizes([{ ...small, isDefault: false }, large]));
    expect(noDefault.errors).toEqual({ variants: 'default_count' });
  });

  it('keeps the IDs of sizes that were already saved', async () => {
    const form = dishToForm(sized, CATEGORY, 'USD');
    const { errors, values } = await resolve(form);
    expect(errors).toEqual({});
    expect(values.variants.map((variant) => variant.id)).toEqual([SMALL, LARGE]);
  });

  it('checks the other fields with the shared schema', async () => {
    const { errors } = await resolve(
      newDish({ name: named, price: '5', calories: '12.5', prepMinutes: '601', limited: true }),
    );
    expect(errors).toEqual({
      calories: 'invalid_type',
      prepMinutes: 'too_big',
      windows: 'too_small',
    });
    const typed = await resolve(newDish({ name: named, price: '5', calories: '١٢٠٠' }));
    expect(typed.values.calories).toBe(1200);
  });
});

describe('where an issue is shown', () => {
  it('moves API paths to the fields of the form', () => {
    expect(dishPath('name', 'ar')).toBe('name.ar');
    expect(dishPath('name.fr', 'ar')).toBe('name.fr');
    expect(dishPath('basePriceMinor', 'en')).toBe('price');
    expect(dishPath('imageAssetId', 'en')).toBe('image');
    expect(dishPath('availabilitySchedule', 'en')).toBe('windows');
    expect(dishPath('availabilitySchedule.0.to', 'en')).toBe('windows.0.to');
    expect(dishPath('variants.2.priceMinor', 'en')).toBe('variants.2.price');
    expect(dishPath('variants.2.name', 'ar')).toBe('variants.2.name.ar');
    expect(dishPath('variants.2.name.fr', 'ar')).toBe('variants.2.name.fr');
    expect(dishPath('variants.1.id', 'en')).toBe('variants');
    expect(dishPath('calories', 'en')).toBe('calories');
  });

  it('opens the tab that shows a refused field', () => {
    expect(dishTabOf('name.en', 'en')).toBe('basics');
    expect(dishTabOf('name.ar', 'en')).toBe('translations');
    expect(dishTabOf('description.fr', 'ar')).toBe('translations');
    expect(dishTabOf('price', 'en')).toBe('prices');
    expect(dishTabOf('variants.0.name.en', 'en')).toBe('prices');
    expect(dishTabOf('windows.0.from', 'en')).toBe('visibility');
    expect(dishTabOf('calories', 'en')).toBe('basics');
  });
});

describe('what a save sends', () => {
  async function input(form: DishForm): Promise<DishInput> {
    const { errors, values } = await resolve(form);
    expect(errors).toEqual({});
    return values;
  }

  it('sends nothing when nothing changed', async () => {
    expect(dishPatch(dish(), await input(dishToForm(dish(), CATEGORY, 'USD')))).toEqual({});
    expect(dishPatch(sized, await input(dishToForm(sized, CATEGORY, 'USD')))).toEqual({});
  });

  it('sends only the fields that changed', async () => {
    const form = dishToForm(dish(), CATEGORY, 'USD');
    const changed = await input({
      ...form,
      price: '7',
      dietTags: ['vegetarian', 'vegan'],
      kitchenStationId: STATION,
    });
    expect(dishPatch(dish(), changed)).toEqual({ basePriceMinor: 700, kitchenStationId: STATION });
  });

  it('sends the whole list of sizes when one changes, with the IDs it keeps', async () => {
    const form = dishToForm(sized, CATEGORY, 'USD');
    const [small, large] = form.variants;
    if (!small || !large) throw new Error('two sizes');
    const changed = await input({ ...form, variants: [small, { ...large, price: '9.50' }] });
    expect(dishPatch(sized, changed)).toEqual({
      variants: [
        { id: SMALL, name: { en: 'Small' }, priceMinor: 500, isDefault: true },
        { id: LARGE, name: { en: 'Large' }, priceMinor: 950, isDefault: false },
      ],
    });
  });

  it('turns a dish with sizes back into one price', async () => {
    const form = dishToForm(sized, CATEGORY, 'USD');
    const single = await input({ ...form, ...switchPricing(form, false) });
    expect(dishPatch(sized, single)).toEqual({ basePriceMinor: 500, variants: [] });
  });

  it('creates a dish with its sizes, which have no IDs yet', async () => {
    const small = { ...newVariant('5', true), name: { en: 'Small', ar: '', fr: '' } };
    const values = await input(newDish({ name: named, hasSizes: true, variants: [small] }));
    expect(dishCreateBody(values).variants).toEqual([
      { name: { en: 'Small' }, priceMinor: 500, isDefault: true },
    ]);
  });

  it('notices a changed description, which asks for the allergens again', () => {
    const form = dishToForm(dish(), CATEGORY, 'USD');
    expect(descriptionChanged(dish(), form)).toBe(false);
    expect(descriptionChanged(dish(), { ...form, name: { ...form.name, en: 'Hommos' } })).toBe(
      false,
    );
    expect(
      descriptionChanged(dish(), {
        ...form,
        description: { ...form.description, ar: 'حمص بطحينة' },
      }),
    ).toBe(true);
    expect(descriptionChanged(null, form)).toBe(false);
  });

  it('shows an uploaded photo once it is ready', () => {
    const asset: AssetView = {
      id: ASSET,
      kind: 'image',
      status: 'ready',
      mime: 'image/jpeg',
      bytes: 1000,
      width: 1600,
      height: 1200,
      thumbhash: null,
      variants: [{ format: 'webp', width: 640, url: 'https://cdn.example/a.webp' }],
      failureReason: null,
      originalFilename: 'hummus.jpg',
      createdAt: '2026-12-09T10:00:00.000Z',
    };
    expect(assetImage(asset)).toEqual({
      assetId: ASSET,
      width: 1600,
      height: 1200,
      thumbhash: null,
      variants: asset.variants,
    });
    expect(assetImage({ ...asset, status: 'pending', width: null })).toBeNull();
  });
});

describe('the dish list', () => {
  const a = dish({ id: '0199f2a4-5b6c-7d8e-9f01-0000000000a1' });
  const b = dish({ id: '0199f2a4-5b6c-7d8e-9f01-0000000000b1', categoryId: OTHER_CATEGORY });
  const c = dish({ id: '0199f2a4-5b6c-7d8e-9f01-0000000000c1' });

  it('groups dishes by category, keeping their order', () => {
    const groups = dishesByCategory([a, b, c]);
    expect(groups.get(CATEGORY)?.map((item) => item.id)).toEqual([a.id, c.id]);
    expect(groups.get(OTHER_CATEGORY)?.map((item) => item.id)).toEqual([b.id]);
  });

  it('flags each enabled language without a name', () => {
    expect(missingNameLocales(dish(), ['en', 'ar'])).toEqual([]);
    expect(missingNameLocales(dish(), ['en', 'ar', 'fr'])).toEqual(['fr']);
    expect(missingNameLocales(dish({ name: { en: 'Hummus', ar: ' ' } }), ['ar'])).toEqual(['ar']);
  });

  it('shows one price, or the range of sizes', () => {
    expect(dishPriceRange(dish())).toEqual({ min: 650, max: 650, sizes: 0 });
    expect(dishPriceRange(sized)).toEqual({ min: 500, max: 900, sizes: 2 });
  });

  it("edits the name in the reader's language when the restaurant shows it", () => {
    expect(quickEditLocale('ar', ['en', 'ar'], 'en')).toBe('ar');
    expect(quickEditLocale('fr', ['en', 'ar'], 'ar')).toBe('ar');
  });

  it('quick-edits a name and a price, or says why not', () => {
    const settings = { defaultLocale: 'en' as const, currency: 'USD' as const };
    expect(
      quickEditPatch(dish(), { locale: 'en', name: 'Hummus', price: '6.50' }, settings),
    ).toEqual({ ok: true, patch: {} });
    expect(
      quickEditPatch(dish(), { locale: 'ar', name: 'حمص بيروتي', price: '٧' }, settings),
    ).toEqual({
      ok: true,
      patch: { name: { en: 'Hummus', ar: 'حمص بيروتي' }, basePriceMinor: 700 },
    });
    expect(quickEditPatch(dish(), { locale: 'ar', name: '', price: null }, settings)).toEqual({
      ok: true,
      patch: { name: { en: 'Hummus' } },
    });
    expect(quickEditPatch(dish(), { locale: 'en', name: ' ', price: null }, settings)).toEqual({
      ok: false,
      field: 'name',
      code: 'custom',
    });
    expect(
      quickEditPatch(dish(), { locale: 'en', name: 'Hummus', price: '6.555' }, settings),
    ).toEqual({ ok: false, field: 'price', code: 'too_precise' });
    expect(quickEditPatch(dish(), { locale: 'en', name: 'Hummus', price: '0' }, settings)).toEqual({
      ok: false,
      field: 'price',
      code: 'price_required',
    });
    // A dish with sizes has its prices in the drawer; the quick edit leaves them.
    expect(quickEditPatch(sized, { locale: 'en', name: 'Hummus', price: '1' }, settings)).toEqual({
      ok: true,
      patch: {},
    });
  });

  it('updates the list after a reorder, a bulk action and a save', () => {
    expect(replaceCategoryDishes([a, b, c], CATEGORY, [c, a]).map((item) => item.id)).toEqual([
      b.id,
      c.id,
      a.id,
    ]);
    const hidden = { ...a, isVisible: false };
    expect(applyBulk([a, b, c], [hidden], false)).toEqual([hidden, b, c]);
    const moved = { ...a, categoryId: OTHER_CATEGORY };
    expect(applyBulk([a, b, c], [moved], true)).toEqual([b, c, moved]);
    const renamed = { ...c, name: { en: 'Baba ghanouj' } };
    expect(upsertDish([a, b, c], renamed)).toEqual([a, b, renamed]);
    expect(upsertDish([a, b], c)).toEqual([a, b, c]);
    const elsewhere = { ...a, categoryId: OTHER_CATEGORY };
    expect(upsertDish([a, b, c], elsewhere)).toEqual([b, c, elsewhere]);
  });
});

describe('errorPaths', () => {
  it('lists every error of a nested form once, a list error at the list', async () => {
    const { errorPaths } = await import('./form-resolver');
    expect(
      errorPaths({
        name: { en: { type: 'custom', message: 'x', ref: {} } },
        variants: { root: { type: 'default_count' }, 1: { price: { type: 'too_precise' } } },
        calories: { type: 'invalid_type' },
      }),
      // A list's rows come before its own error: JavaScript lists number keys first.
    ).toEqual(['name.en', 'variants.1.price', 'variants', 'calories']);
    expect(errorPaths(undefined)).toEqual([]);
  });
});

describe('ingredients and groups of options (P2-T05, P2-T06)', () => {
  const CHICKPEAS = '0199f2a4-5b6c-7d8e-9f01-23456789ac01';
  const TAHINI = '0199f2a4-5b6c-7d8e-9f01-23456789ac02';
  const PROTEIN = '0199f2a4-5b6c-7d8e-9f01-23456789ad01';
  const SIDE = '0199f2a4-5b6c-7d8e-9f01-23456789ad02';
  const hummus = dish({
    ingredients: [
      { id: TAHINI, name: { en: 'Tahini' }, position: 1, isKey: true, isRemovable: false },
      { id: CHICKPEAS, name: { en: 'Chickpeas' }, position: 0, isKey: true, isRemovable: false },
    ],
    modifierGroupIds: [PROTEIN, SIDE],
  });

  it('shows ingredients in their order and groups as attached', () => {
    const form = dishToForm(hummus, CATEGORY, 'USD');
    expect(form.ingredients.map((entry) => entry.ingredientId)).toEqual([CHICKPEAS, TAHINI]);
    expect(form.modifierGroupIds).toEqual([PROTEIN, SIDE]);
    expect(newIngredient()).toMatchObject({ ingredientId: '', isKey: true, isRemovable: false });
  });

  it('sends only the lists an edit changed, keeping IDs; a new dish sends none', async () => {
    const form = dishToForm(hummus, CATEGORY, 'USD');
    const same = await resolve(form);
    expect(dishPatch(hummus, same.values)).toEqual({});

    const reordered = await resolve({ ...form, modifierGroupIds: [SIDE, PROTEIN] });
    expect(dishPatch(hummus, reordered.values)).toEqual({ modifierGroupIds: [SIDE, PROTEIN] });

    const garlic = { ...newIngredient(), name: { en: 'Garlic', ar: '', fr: '' } };
    const added = await resolve({ ...form, ingredients: [...form.ingredients, garlic] });
    expect(dishPatch(hummus, added.values).ingredients).toEqual([
      { id: CHICKPEAS, name: { en: 'Chickpeas' }, isKey: true, isRemovable: false },
      { id: TAHINI, name: { en: 'Tahini' }, isKey: true, isRemovable: false },
      { name: { en: 'Garlic' }, isKey: true, isRemovable: false },
    ]);
    expect(dishCreateBody(added.values).ingredients.every((entry) => !('id' in entry))).toBe(true);
  });

  it('refuses unnamed and repeated ingredients, on the Ingredients tab', async () => {
    const form = dishToForm(hummus, CATEGORY, 'USD');
    const unnamed = { ...newIngredient(), name: { en: '', ar: 'ثوم', fr: '' } };
    const repeated = { ...newIngredient(), name: { en: ' tahini', ar: '', fr: '' } };
    const { errors } = await resolve({
      ...form,
      ingredients: [...form.ingredients, unnamed, repeated],
    });
    expect(errors).toMatchObject({
      'ingredients.2.name.en': 'custom',
      'ingredients.3.name.en': 'duplicate_name',
    });
    expect(dishTabOf('ingredients.2.name.en', 'en')).toBe('ingredients');
    expect(dishTabOf('modifierGroupIds', 'en')).toBe('options');
    expect(dishPath('ingredients.0.name', 'ar')).toBe('ingredients.0.name.ar');
    expect(dishPath('ingredients.1.id', 'en')).toBe('ingredients');
    expect(dishPath('modifierGroupIds.3', 'en')).toBe('modifierGroupIds');
  });

  it("says which edits ask for a confirmed dish's allergens again", () => {
    const form = dishToForm(hummus, CATEGORY, 'USD');
    expect(allergenChanges(hummus, form)).toEqual([]);
    // The order of the groups is not an allergen fact; the set is.
    expect(allergenChanges(hummus, { ...form, modifierGroupIds: [SIDE, PROTEIN] })).toEqual([]);
    expect(allergenChanges(hummus, { ...form, modifierGroupIds: [SIDE] })).toEqual(['options']);
    const flipped = form.ingredients.map((entry, index) =>
      index === 0 ? { ...entry, isRemovable: true } : entry,
    );
    expect(allergenChanges(hummus, { ...form, ingredients: flipped })).toEqual(['ingredients']);
    expect(
      allergenChanges(hummus, { ...form, ingredients: [...form.ingredients].reverse() }),
    ).toEqual(['ingredients']);
    // An unconfirmed dish has nothing to lose.
    expect(
      allergenChanges(dish({ ...hummus, allergensConfirmedAt: null }), {
        ...form,
        ingredients: [],
      }),
    ).toEqual([]);
  });

  it('says what unsaved edit holds back a confirmation, confirmed or not', () => {
    const unconfirmed = dish({ ...hummus, allergensConfirmedAt: null });
    const form = dishToForm(unconfirmed, CATEGORY, 'USD');
    expect(basisChanges(unconfirmed, form)).toEqual([]);
    expect(basisChanges(unconfirmed, { ...form, ingredients: [] })).toEqual(['ingredients']);
    expect(
      basisChanges(unconfirmed, {
        ...form,
        description: { ...form.description, en: 'Now with pine nuts' },
        modifierGroupIds: [],
      }),
    ).toEqual(['description', 'options']);
    // A dish not saved yet has no allergens to confirm.
    expect(basisChanges(null, form)).toEqual([]);
  });

  it("tells whether someone changed what a dish's confirmation covers", () => {
    expect(basisDiffers(hummus, { ...hummus, contentVersion: 9, basePriceMinor: 900 })).toBe(false);
    // The order of the groups is not an allergen fact.
    expect(
      basisDiffers(hummus, { ...hummus, modifierGroupIds: [...hummus.modifierGroupIds].reverse() }),
    ).toBe(false);
    expect(basisDiffers(hummus, { ...hummus, description: { en: 'With pine nuts' } })).toBe(true);
    expect(basisDiffers(hummus, { ...hummus, modifierGroupIds: [] })).toBe(true);
    expect(basisDiffers(hummus, { ...hummus, ingredients: [] })).toBe(true);
  });
});
