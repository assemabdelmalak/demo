import { describe, expect, it } from 'vitest';

import { type MenuItem } from './menu-items';
import {
  dishesLeftWithoutChoice,
  groupCreateBody,
  type GroupForm,
  groupInput,
  groupPatch,
  groupPath,
  groupResolver,
  groupRule,
  groupToForm,
  type ModifierGroup,
  moveInList,
  newOption,
  optionAllergenState,
  type OptionForm,
  sameAllergens,
  typedRule,
  unconfirmedOptions,
} from './modifier-groups';

const GROUP = '0199f2a4-5b6c-7d8e-9f01-23456789ab10';
const CHICKEN = '0199f2a4-5b6c-7d8e-9f01-23456789ab11';
const HALLOUMI = '0199f2a4-5b6c-7d8e-9f01-23456789ab12';

function protein(overrides: Partial<ModifierGroup> = {}): ModifierGroup {
  return {
    id: GROUP,
    restaurantId: '0199f2a4-5b6c-7d8e-9f01-23456789abce',
    name: { en: 'Add protein', ar: 'أضف بروتين' },
    translationMeta: {},
    minSelect: 0,
    maxSelect: 1,
    position: 0,
    itemCount: 2,
    // Out of order on purpose: the drawer follows `position`.
    options: [
      {
        id: HALLOUMI,
        name: { en: 'Halloumi' },
        priceDeltaMinor: 250,
        position: 1,
        isDefault: false,
        isAvailable: true,
        addsAllergens: ['milk'],
        addsAllergensConfirmedAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: CHICKEN,
        name: { en: 'Chicken' },
        priceDeltaMinor: 300,
        position: 0,
        isDefault: false,
        isAvailable: true,
        addsAllergens: [],
        addsAllergensConfirmedAt: null,
      },
    ],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

const option = (en: string, extra: Partial<OptionForm> = {}): OptionForm => ({
  ...newOption(),
  name: { en, ar: '', fr: '' },
  ...extra,
});

const form = (extra: Partial<GroupForm> = {}): GroupForm => ({
  name: { en: 'Side', ar: '', fr: '' },
  minSelect: '1',
  maxSelect: '1',
  options: [option('Fries', { isDefault: true }), option('Salad')],
  ...extra,
});

async function resolve(values: GroupForm, currency: 'USD' | 'LBP' = 'USD') {
  const resolver = groupResolver('en', currency);
  const result = await resolver(values, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
  return result;
}

/** The form errors as `path: type`, flattened. */
function flat(errors: object, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(errors as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const type = (value as { type?: unknown }).type;
    if (typeof type === 'string') out[path] = type;
    Object.assign(out, flat(value, path));
  }
  return out;
}

describe('groupToForm', () => {
  it('starts a new group optional, single-choice, with one empty option', () => {
    expect(groupToForm(null, 'USD')).toMatchObject({
      minSelect: '0',
      maxSelect: '1',
      options: [{ optionId: '', price: '', isAvailable: true, addsAllergens: [] }],
    });
  });

  it('shows options in their order, prices as typed, no extra charge as empty', () => {
    const shown = groupToForm(
      protein({
        options: [{ ...protein().options[1]!, priceDeltaMinor: 0 }, protein().options[0]!],
      }),
      'USD',
    );
    expect(shown.options.map((entry) => [entry.optionId, entry.price])).toEqual([
      [CHICKEN, ''],
      [HALLOUMI, '2.50'],
    ]);
  });
});

describe('groupResolver', () => {
  it('passes a group a diner can complete, with prices in minor units', async () => {
    const result = await resolve(
      form({ options: [option('Fries', { isDefault: true }), option('Salad', { price: '1.5' })] }),
    );
    expect(result.errors).toEqual({});
    expect(result.values).toMatchObject({
      minSelect: 1,
      maxSelect: 1,
      options: [{ priceDeltaMinor: 0 }, { priceDeltaMinor: 150 }],
    });
  });

  it('says what is wrong where it shows', async () => {
    expect(flat((await resolve(form({ minSelect: 'two' }))).errors)).toMatchObject({
      minSelect: 'invalid',
    });
    expect(flat((await resolve(form({ minSelect: '2', maxSelect: '1' }))).errors)).toMatchObject({
      minSelect: 'min_above_max',
    });
    expect(
      flat(
        (
          await resolve(
            form({
              options: [option('Fries', { isDefault: true }), option('Salad', { isDefault: true })],
            }),
          )
        ).errors,
      ),
    ).toMatchObject({ options: 'too_many_defaults' });
    expect(flat((await resolve(form({ options: [] }))).errors)).toMatchObject({
      options: 'too_few_options',
    });
    expect(
      flat((await resolve(form({ options: [option('Fries'), option('fries ')] }))).errors),
    ).toMatchObject({ 'options.1.name.en': 'duplicate_name' });
    expect(
      flat((await resolve(form({ name: { en: '', ar: 'جانبي', fr: '' } }))).errors),
    ).toMatchObject({
      'name.en': 'custom',
    });
    expect(
      flat(
        (await resolve(form({ options: [option('Fries', { price: '-1' }), option('Salad')] })))
          .errors,
      ),
    ).toMatchObject({ 'options.0.price': 'negative' });
    expect(
      flat(
        (await resolve(form({ options: [option('Fries', { price: '1.005' }), option('Salad')] })))
          .errors,
      ),
    ).toMatchObject({ 'options.0.price': 'too_precise' });
  });
});

describe('groupPath', () => {
  it('moves API paths to the fields that show them', () => {
    expect(groupPath('name', 'ar')).toBe('name.ar');
    expect(groupPath('options.2.priceDeltaMinor', 'en')).toBe('options.2.price');
    expect(groupPath('options.0.name', 'en')).toBe('options.0.name.en');
    expect(groupPath('options.1.id', 'en')).toBe('options');
    expect(groupPath('maxSelect', 'en')).toBe('maxSelect');
  });
});

describe('groupPatch and groupCreateBody', () => {
  const stored = protein();
  type Input = Parameters<typeof groupPatch>[1];
  const input = (overrides: Partial<Input> = {}): Input => ({
    ...(groupInput(groupToForm(stored, 'USD'), 'USD') as Input),
    ...overrides,
  });

  it('sends nothing for an unchanged group, and only what changed otherwise', () => {
    expect(groupPatch(stored, input())).toEqual({});
    expect(Object.keys(groupPatch(stored, input({ maxSelect: 2 })))).toEqual(['maxSelect']);
    const reordered = input();
    reordered.options.reverse();
    expect(Object.keys(groupPatch(stored, reordered))).toEqual(['options']);
  });

  it('sends a new group without option IDs', () => {
    const body = groupCreateBody(input());
    expect(body.options.every((entry) => !('id' in entry))).toBe(true);
  });
});

describe('option allergen state', () => {
  const [chicken, halloumi] = groupToForm(protein(), 'USD').options;

  it('confirms only a saved option whose allergens the form has not changed', () => {
    expect(optionAllergenState(protein(), halloumi!)).toBe('confirmed');
    expect(optionAllergenState(protein(), chicken!)).toBe('unconfirmed');
    expect(optionAllergenState(protein(), { ...halloumi!, addsAllergens: ['eggs', 'milk'] })).toBe(
      'unsaved',
    );
    expect(optionAllergenState(protein(), newOption())).toBe('unsaved');
    expect(optionAllergenState(null, halloumi!)).toBe('unsaved');
  });

  it('lists the options the menu page flags, and compares allergens as sets', () => {
    expect(unconfirmedOptions(protein()).map((entry) => entry.id)).toEqual([CHICKEN]);
    expect(sameAllergens(['milk', 'eggs'], ['eggs', 'milk'])).toBe(true);
    expect(sameAllergens(['milk'], ['milk', 'eggs'])).toBe(false);
  });
});

describe('groupRule', () => {
  it('reads a group the way an owner would say it', () => {
    expect(groupRule(0, 1).key).toBe('optionalOne');
    expect(groupRule(0, 3).key).toBe('optionalUpTo');
    expect(groupRule(1, 1).key).toBe('exactly');
    expect(groupRule(1, 3)).toEqual({ key: 'between', values: { min: 1, max: 3 } });
    expect(typedRule({ minSelect: '٢', maxSelect: '3' })?.key).toBe('between');
    expect(typedRule({ minSelect: '3', maxSelect: '2' })).toBeNull();
    expect(typedRule({ minSelect: '', maxSelect: '2' })).toBeNull();
  });
});

describe('moveInList', () => {
  it('moves one place and leaves the ends alone', () => {
    expect(moveInList(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveInList(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveInList(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveInList(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});

describe('dishesLeftWithoutChoice (P4-T09.c)', () => {
  const dish = (id: string, extra: Partial<MenuItem> = {}) =>
    ({
      id,
      name: { en: id },
      isVisible: true,
      isAvailable: true,
      modifierGroupIds: [GROUP],
      ...extra,
    }) as MenuItem;
  const draft = {
    items: [
      dish('grill'),
      dish('tawook'),
      dish('hidden', { isVisible: false }),
      dish('off', { isAvailable: false }),
      dish('hummus', { modifierGroupIds: [] }),
    ],
  };
  const side = (min: string, fries: boolean, salad: boolean) => ({
    minSelect: min,
    maxSelect: '1',
    options: [
      option('Fries', { optionId: CHICKEN, isAvailable: fries }),
      option('Salad', { optionId: HALLOUMI, isAvailable: salad }),
    ],
  });
  const ids = (items: MenuItem[]) => items.map((item) => item.id);

  it('names the visible dishes on the group once no option is left to choose', () => {
    expect(ids(dishesLeftWithoutChoice(draft, GROUP, side('1', false, false)))).toEqual([
      'grill',
      'tawook',
    ]);
  });

  it('says nothing while enough options are on, or the group is optional', () => {
    expect(dishesLeftWithoutChoice(draft, GROUP, side('1', true, false))).toEqual([]);
    expect(dishesLeftWithoutChoice(draft, GROUP, side('0', false, false))).toEqual([]);
  });

  it('counts how many a group needs: two to pick with one left on is too few', () => {
    expect(
      ids(dishesLeftWithoutChoice(draft, GROUP, { ...side('2', true, false), maxSelect: '2' })),
    ).toEqual(['grill', 'tawook']);
    expect(
      dishesLeftWithoutChoice(draft, GROUP, { ...side('2', true, true), maxSelect: '2' }),
    ).toEqual([]);
  });

  it('counts a new option that is switched on, and warns of nothing for a new group', () => {
    const typed = side('1', false, false);
    expect(
      dishesLeftWithoutChoice(draft, GROUP, {
        ...typed,
        options: [...typed.options, option('Rice')],
      }),
    ).toEqual([]);
    expect(dishesLeftWithoutChoice(draft, null, typed)).toEqual([]);
  });

  it('waits for a count it can read, Arabic digits included', () => {
    expect(dishesLeftWithoutChoice(draft, GROUP, side('', false, false))).toEqual([]);
    expect(ids(dishesLeftWithoutChoice(draft, GROUP, side('١', false, false)))).toHaveLength(2);
  });
});
