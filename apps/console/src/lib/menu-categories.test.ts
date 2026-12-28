import { type FieldValues, type ResolverOptions } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import {
  categoryInput,
  categoryPath,
  categoryResolver,
  categoryToForm,
  dayRuns,
  localizedName,
  type MenuCategory,
  moveCategory,
  moveTargets,
  newScheduleWindow,
  stationInput,
  stationResolver,
  stationToForm,
  toggleDay,
  weekdayName,
} from './menu-categories';

const category: MenuCategory = {
  id: '0199f2a4-5b6c-7d8e-9f01-23456789abcd',
  restaurantId: '0199f2a4-5b6c-7d8e-9f01-23456789abce',
  name: { en: 'Breakfast', ar: 'فطور', fr: 'Petit-déjeuner' },
  translationMeta: {},
  position: 0,
  isVisible: false,
  availabilitySchedule: [{ days: [0, 6], from: '08:00', to: '11:30' }],
  kitchenStationId: '0199f2a4-5b6c-7d8e-9f01-23456789abcf',
  itemCount: 3,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

function options<F extends FieldValues>(): ResolverOptions<F> {
  return { fields: {}, shouldUseNativeValidation: false };
}

/** The error types a resolver sets, by dotted path; the values it passes on when valid. */
async function resolve<F extends object>(
  resolver: (values: F, context: unknown, options: ResolverOptions<F>) => unknown,
  values: F,
): Promise<{ errors: Record<string, string>; values: unknown }> {
  const result = (await resolver(values, undefined, options<F>())) as {
    errors: Record<string, unknown>;
    values: unknown;
  };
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

describe('localizedName', () => {
  it("prefers the reader's language, then the default, then any", () => {
    expect(localizedName({ en: 'Mezze', ar: 'مازة' }, 'ar', 'en')).toBe('مازة');
    expect(localizedName({ en: 'Mezze' }, 'ar', 'en')).toBe('Mezze');
    expect(localizedName({ fr: 'Grillades' }, 'ar', 'en')).toBe('Grillades');
    expect(localizedName({ ar: '  ', en: 'Mezze' }, 'ar', 'ar')).toBe('Mezze');
    expect(localizedName({}, 'en', 'en')).toBe('');
  });
});

describe('the category form', () => {
  it('starts a new category visible, always offered and without a station', () => {
    expect(categoryToForm(null)).toEqual({
      name: { en: '', ar: '', fr: '' },
      isVisible: true,
      limited: false,
      windows: [],
      kitchenStationId: '',
    });
  });

  it('round-trips a category, keeping a language the restaurant does not show', () => {
    const form = categoryToForm(category);
    expect(form).toMatchObject({ limited: true, kitchenStationId: category.kitchenStationId });
    expect(categoryInput(form)).toEqual({
      name: category.name,
      isVisible: false,
      availabilitySchedule: category.availabilitySchedule,
      kitchenStationId: category.kitchenStationId,
    });
    // Editing the form's copy leaves the category's schedule alone.
    form.windows[0]?.days.push(3);
    expect(category.availabilitySchedule?.[0]?.days).toEqual([0, 6]);
  });

  it('sends no schedule when always offered, even if windows were filled in', () => {
    const form = { ...categoryToForm(category), limited: false };
    expect(categoryInput(form)).toMatchObject({ availabilitySchedule: null });
    expect(categoryInput({ ...form, kitchenStationId: '' })).toMatchObject({
      kitchenStationId: null,
    });
  });

  it("needs the name in the restaurant's default language", async () => {
    const form = categoryToForm(null);
    form.name.en = 'Mezze';
    expect((await resolve(categoryResolver('ar'), form)).errors).toEqual({ 'name.ar': 'custom' });
    expect((await resolve(categoryResolver('en'), form)).errors).toEqual({});
    // No name at all is shown at the default language's input.
    expect((await resolve(categoryResolver('ar'), categoryToForm(null))).errors).toEqual({
      'name.ar': 'custom',
    });
    form.name.en = 'x'.repeat(81);
    expect((await resolve(categoryResolver('en'), form)).errors).toEqual({ 'name.en': 'too_big' });
  });

  it('checks each window and the list of windows', async () => {
    const form = { ...categoryToForm(null), limited: true };
    form.name.en = 'Lunch';
    form.windows = [
      { days: [], from: '12:00', to: '16:00' },
      { days: [1], from: '9:00', to: '16:00' },
      { days: [2], from: '12:00', to: '12:00' },
    ];
    expect((await resolve(categoryResolver('en'), form)).errors).toEqual({
      'windows.0.days': 'too_small',
      'windows.1.from': 'invalid_format',
      'windows.2.to': 'custom',
    });
    form.windows = [];
    expect((await resolve(categoryResolver('en'), form)).errors).toEqual({ windows: 'too_small' });
    form.windows = Array.from({ length: 15 }, newScheduleWindow);
    expect((await resolve(categoryResolver('en'), form)).errors).toEqual({ windows: 'too_big' });
  });

  it('passes on a valid schedule with its days in order', async () => {
    const form = { ...categoryToForm(null), limited: true };
    form.name.en = 'Brunch';
    form.windows = [{ days: [0, 6, 5], from: '22:00', to: '02:00' }];
    const { errors, values } = await resolve(categoryResolver('en'), form);
    expect(errors).toEqual({});
    expect(values).toMatchObject({
      availabilitySchedule: [{ days: [0, 5, 6], from: '22:00', to: '02:00' }],
    });
  });

  it("moves the API's field paths to the fields that show them", () => {
    expect(categoryPath('name', 'ar')).toBe('name.ar');
    expect(categoryPath('name.en', 'ar')).toBe('name.en');
    expect(categoryPath('availabilitySchedule', 'en')).toBe('windows');
    expect(categoryPath('availabilitySchedule.1.to', 'en')).toBe('windows.1.to');
    expect(categoryPath('kitchenStationId', 'en')).toBe('kitchenStationId');
  });
});

describe('the station form', () => {
  it('needs a name in any one language, at most 40 characters', async () => {
    expect((await resolve(stationResolver('ar'), stationToForm(null))).errors).toEqual({
      'name.ar': 'custom',
    });
    const form = stationToForm(null);
    form.name.en = 'Grill';
    expect((await resolve(stationResolver('ar'), form)).errors).toEqual({});
    expect(stationInput(form)).toEqual({ name: { en: 'Grill' } });
    form.name.en = 'x'.repeat(41);
    expect((await resolve(stationResolver('ar'), form)).errors).toEqual({ 'name.en': 'too_big' });
  });
});

describe('the list', () => {
  it('toggles days and keeps them in order', () => {
    expect(toggleDay([1, 5], 3)).toEqual([1, 3, 5]);
    expect(toggleDay([1, 3, 5], 3)).toEqual([1, 5]);
    expect(toggleDay([], 0)).toEqual([0]);
  });

  it('groups days into Monday-first runs, Sunday last', () => {
    expect(dayRuns([1, 2, 3, 4, 5])).toEqual([[1, 2, 3, 4, 5]]);
    expect(dayRuns([0, 6])).toEqual([[6, 0]]);
    expect(dayRuns([0, 1])).toEqual([[1], [0]]);
    expect(dayRuns([1, 3, 4, 5, 0])).toEqual([[1], [3, 4, 5], [0]]);
    expect(dayRuns([])).toEqual([]);
  });

  it('names weekdays in the reader’s language whatever the timezone', () => {
    expect(weekdayName('en', 0, 'long')).toBe('Sunday');
    expect(weekdayName('en', 5, 'short')).toBe('Fri');
    expect(weekdayName('ar', 1, 'long')).toBe('الاثنين');
  });

  it('moves one category to where another was', () => {
    const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const ids = (moved: { id: string }[]) => moved.map((item) => item.id).join('');
    expect(ids(moveCategory(list, 'a', 'c'))).toBe('bcad');
    expect(ids(moveCategory(list, 'd', 'a'))).toBe('dabc');
    expect(ids(moveCategory(list, 'b', 'b'))).toBe('abcd');
    expect(ids(moveCategory(list, 'x', 'a'))).toBe('abcd');
    expect(ids(list)).toBe('abcd');
  });

  it('offers every other category as somewhere to move dishes', () => {
    expect(moveTargets([{ id: 'a' }, { id: 'b' }], 'a')).toEqual([{ id: 'b' }]);
    expect(moveTargets([{ id: 'a' }], 'a')).toEqual([]);
  });
});
