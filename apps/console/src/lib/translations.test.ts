import { createFormControl } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import { type MenuCategory, type MenuDraft } from './menu-categories';
import { type DishForm, dishToForm, dishPatch, dishResolver, type MenuItem } from './menu-items';
import { type ModifierGroup } from './modifier-groups';
import {
  glossaryResolver,
  type GlossaryForm,
  glossaryToForm,
  localesToCheck,
  outdatedTranslations,
  rebaseForm,
  takeIn,
  translationGaps,
  translationsToCheck,
  withMarks,
} from './translations';

const AT = '2026-12-29T00:00:00.000Z';
const base = { restaurantId: 'r', position: 0, isVisible: true, availabilitySchedule: null };

const category = (id: string, over: Partial<MenuCategory> = {}): MenuCategory => ({
  ...base,
  id,
  name: { en: id, ar: `${id}-ar` },
  kitchenStationId: null,
  itemCount: 0,
  translationMeta: {},
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const dish = (id: string, categoryId: string, over: Partial<MenuItem> = {}): MenuItem => ({
  ...base,
  id,
  categoryId,
  name: { en: id, ar: `${id}-ar` },
  description: null,
  basePriceMinor: 500,
  variants: [],
  imageAssetId: null,
  image: null,
  isAvailable: true,
  spiceLevel: null,
  calories: null,
  prepMinutes: null,
  dietTags: [],
  itemTags: [],
  kitchenStationId: null,
  ingredients: [],
  modifierGroupIds: [],
  allergensConfirmedAt: null,
  allergensNeedReview: true,
  allergensLastConfirmedAt: null,
  translationMeta: {},
  contentVersion: 1,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const ingredient = (id: string, name: Record<string, string>, position = 0) => ({
  id,
  name,
  position,
  isKey: true,
  isRemovable: false,
});
const group = (id: string, over: Partial<ModifierGroup> = {}): ModifierGroup => ({
  id,
  restaurantId: 'r',
  name: { en: id, ar: `${id}-ar` },
  minSelect: 0,
  maxSelect: 1,
  position: 0,
  itemCount: 1,
  options: [],
  translationMeta: {},
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const draft = (over: Partial<MenuDraft>): MenuDraft => ({
  restaurantId: 'r',
  defaultLocale: 'en',
  enabledLocales: ['en', 'ar'],
  baseCurrency: 'USD',
  categories: [],
  items: [],
  modifierGroups: [],
  kitchenStations: [],
  ...over,
});

describe('what misses a language', () => {
  const menu = draft({
    categories: [category('mezza', { name: { en: 'Mezza' } }), category('grills')],
    items: [
      dish('hummus', 'mezza', {
        name: { en: 'Hummus' },
        description: { en: 'With tahini' },
        modifierGroupIds: ['bread'],
      }),
      dish('labneh', 'mezza', {
        name: { en: 'Labneh' },
        ingredients: [ingredient('i', { en: 'Mint' })],
        allergensConfirmedAt: AT,
      }),
      dish('kafta', 'grills'),
    ],
    modifierGroups: [group('bread', { name: { en: 'Bread' } })],
  });

  it('counts what one press fills, and the confirmed dishes that wait', () => {
    // Mezza, Hummus and its description, Labneh, Bread; Labneh's mint waits.
    expect(translationGaps(menu)).toEqual({ texts: 5, waiting: ['labneh'] });
    expect(translationGaps(menu, { itemIds: ['hummus'] })).toEqual({ texts: 3, waiting: [] });
    expect(translationGaps(menu, { categoryIds: ['grills'] })).toEqual({ texts: 0, waiting: [] });
    // Another language counts too, a language that is off does not.
    expect(translationGaps({ ...menu, enabledLocales: ['en'] })).toEqual({ texts: 0, waiting: [] });
    expect(
      translationGaps({ ...menu, enabledLocales: ['en', 'ar', 'fr'] }, { itemIds: ['kafta'] })
        .texts,
    ).toBe(1);
  });
});

describe('what AI wrote and nobody checked', () => {
  const machine = { name: { ar: 'machine', fr: 'machine' } } as const;

  it('lists it in menu order, in the languages diners can choose', () => {
    const menu = draft({
      categories: [category('mezza'), category('grills', { translationMeta: machine })],
      items: [
        dish('kafta', 'grills', { translationMeta: { name: { ar: 'machine' } } }),
        dish('hummus', 'mezza', { translationMeta: { name: { ar: 'machine' } } }),
        dish('labneh', 'mezza', { translationMeta: { name: { ar: 'owner' } } }),
        // Off for diners, and a mark without words.
        dish('fattoush', 'mezza', {
          name: { en: 'Fattoush', fr: 'Fattouche' },
          translationMeta: machine,
        }),
      ],
      modifierGroups: [group('bread', { translationMeta: { options: { ar: 'machine' } } })],
    });
    const list = () => translationsToCheck(menu).map(({ of, entity }) => [of, entity.id]);
    expect(list()).toEqual([
      ['item', 'hummus'],
      ['category', 'grills'],
      ['item', 'kafta'],
    ]);
    const [, grills] = menu.categories;
    if (!grills) throw new Error('no category');
    expect(localesToCheck(grills, ['en', 'ar', 'fr'])).toEqual(['ar']);
    const after = withMarks(menu, 'category', 'grills', {});
    expect(translationsToCheck(after)).toHaveLength(2);
    expect(after.items).toBe(menu.items);
    const sizes = group('bread', {
      options: [
        {
          id: 'o',
          groupId: 'bread',
          name: { en: 'Pita', ar: 'خبز' },
          position: 0,
          priceDeltaMinor: 0,
          isDefault: false,
          isAvailable: true,
          addsAllergens: [],
          addsAllergensConfirmedAt: null,
        } as ModifierGroup['options'][number],
      ],
      translationMeta: { options: { ar: 'machine' } },
    });
    expect(localesToCheck(sizes, ['en', 'ar'])).toEqual(['ar']);
  });

  it('notices words that were changed under a translation', () => {
    const item = dish('hummus', 'mezza', {
      name: { en: 'Hummus', ar: 'حمص', fr: 'Houmous' },
      description: { en: 'Plain' },
      translationMeta: { name: { ar: 'machine', fr: 'machine' } },
    });
    const form = dishToForm(item, 'mezza', 'USD');
    const typed = (name: Partial<DishForm['name']>) => ({
      ...form,
      name: { ...form.name, ...name },
    });
    expect(outdatedTranslations(item, form)).toEqual([]);
    expect(outdatedTranslations(null, typed({ en: 'Hummus Beiruti' }))).toEqual([]);
    expect(outdatedTranslations(item, typed({ en: 'Hummus Beiruti' }))).toEqual([
      { field: 'name', locale: 'ar' },
      { field: 'name', locale: 'fr' },
    ]);
    // One is corrected in the same edit, the other emptied.
    expect(outdatedTranslations(item, typed({ en: 'Hummus B', ar: 'حمص ب', fr: '' }))).toEqual([]);
    // Correcting a translation changes nothing it was made from.
    expect(outdatedTranslations(item, typed({ ar: 'حمّص' }))).toEqual([]);
  });
});

describe('a form that is open while its texts change', () => {
  const MEZZA = '0199f2a4-5b6c-7d8e-9f01-23456789ab01';
  const [A, B] = ['0199f2a4-5b6c-7d8e-9f01-23456789ab02', '0199f2a4-5b6c-7d8e-9f01-23456789ab03'];
  const before = dish('hummus', MEZZA, {
    name: { en: 'Hummus' },
    description: { en: 'With tahini' },
    ingredients: [ingredient(A, { en: 'Chickpeas' }), ingredient(B, { en: 'Tahini' }, 1)],
  });
  const after: MenuItem = {
    ...before,
    name: { en: 'Hummus', ar: 'حمص' },
    description: { en: 'With tahini', ar: 'مع طحينة' },
    basePriceMinor: 700,
    ingredients: [
      ingredient(A, { en: 'Chickpeas', ar: 'حمّص حب' }),
      ingredient(B, { en: 'Tahini', ar: 'طحينة' }, 1),
    ],
  };
  const forms = [before, after].map((item) => dishToForm(item, MEZZA, 'USD'));
  const [was, saved] = forms as [DishForm, DishForm];

  it('takes everything in where nothing was typed', () => {
    expect(rebaseForm(was, was, saved)).toEqual(saved);
    expect(rebaseForm(saved, was, was)).toEqual(saved);
  });

  it('keeps what was typed, language by language and row by row', () => {
    const [chickpeas, tahini] = was.ingredients;
    if (!chickpeas || !tahini) throw new Error('no ingredients');
    const lemon = { ...chickpeas, ingredientId: '', name: { en: 'Lemon', ar: '', fr: '' } };
    const typed: DishForm = {
      ...was,
      name: { ...was.name, en: 'Hummus Beiruti' },
      price: '6',
      // Moved, one renamed, one new.
      ingredients: [{ ...tahini, name: { ...tahini.name, en: 'Sesame paste' } }, chickpeas, lemon],
    };
    expect(rebaseForm(typed, was, saved)).toEqual({
      ...saved,
      name: { en: 'Hummus Beiruti', ar: 'حمص', fr: '' },
      price: '6',
      ingredients: [
        { ...tahini, name: { en: 'Sesame paste', ar: 'طحينة', fr: '' } },
        saved.ingredients[0],
        lemon,
      ],
    });
  });

  it('so that saving one word takes no translation away', async () => {
    const { formControl: form } = createFormControl<DishForm>({ defaultValues: was });
    let dirty: boolean | undefined;
    form.subscribe({
      formState: { isDirty: true },
      callback: ({ isDirty }) => {
        dirty = isDirty;
      },
    });
    form.setValue('name.en', 'Hummus Beiruti', { shouldDirty: true });
    takeIn(form, was, saved);
    expect(dirty).toBe(true);
    const { values } = await dishResolver('en', 'USD')(form.getValues(), undefined, {
      fields: {},
      shouldUseNativeValidation: false,
    });
    expect(dishPatch(after, values as Parameters<typeof dishPatch>[1])).toEqual({
      name: { en: 'Hummus Beiruti', ar: 'حمص' },
    });
    // Nothing typed is nothing to save.
    form.reset(was);
    takeIn(form, was, saved);
    expect(form.getValues()).toEqual(saved);
    expect(dirty).toBe(false);
  });
});

describe('the glossary form', () => {
  const check = async (form: GlossaryForm) =>
    glossaryResolver('en')(form, undefined, { fields: {}, shouldUseNativeValidation: false });
  const row = (en: string, ar = '', notes = '') => ({ term: { en, ar, fr: '' }, notes });

  it('sends the words as the API takes them', async () => {
    const form = { terms: [row('Fatteh', 'فتة', ' The house special '), row('Beit Tayta')] };
    const { values, errors } = await check(form);
    expect(errors).toEqual({});
    expect(values).toEqual({
      terms: [
        { term: { en: 'Fatteh', ar: 'فتة' }, notes: 'The house special' },
        { term: { en: 'Beit Tayta' }, notes: null },
      ],
    });
    expect(glossaryToForm(values as Parameters<typeof glossaryToForm>[0]).terms[1]).toEqual(
      row('Beit Tayta'),
    );
  });

  it('says a mistake at its field', async () => {
    expect((await check({ terms: [row('Fatteh'), row('')] })).errors).toMatchObject({
      terms: [undefined, { term: { en: { type: 'custom' } } }],
    });
    expect((await check({ terms: [row('Fatteh'), row('fatteh')] })).errors).toMatchObject({
      terms: [undefined, { term: { en: { type: 'custom' } } }],
    });
    expect((await check({ terms: [row('A', '', 'x'.repeat(201))] })).errors).toMatchObject({
      terms: [{ notes: { type: 'too_big' } }],
    });
  });
});
