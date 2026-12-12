import { describe, expect, it } from 'vitest';

import { type MenuSnapshotContent } from '@radd/shared';
import { NO_FILTERS } from '@radd/shared/search';

import { initialMenuFilters, menuFilterOptions } from './menu-filters';
import { type SearchDish } from './menu-search';

const restaurant = (base: 'USD' | 'LBP') =>
  ({
    restaurant: {
      currency: { base, showSecondary: true, rounding: { step: 5000, mode: 'nearest' } },
    },
  }) as unknown as MenuSnapshotContent;

const dish = (fromPrice: number, diets: string[] = []) =>
  ({
    filter: {
      diets,
      spice: 0,
      fromPrice,
      allergens: { confirmed: true, statuses: {} },
      groups: [],
    },
  }) as unknown as SearchDish;

describe('menuFilterOptions (P3-T05.b)', () => {
  it('offers the diets the menu has, the 14 allergens by name and a price slider', () => {
    const options = menuFilterOptions(
      restaurant('USD'),
      [dish(200, ['vegan']), dish(650), dish(3400, ['vegetarian'])],
      'en',
    );
    expect(options.diets).toEqual(['vegetarian', 'vegan', 'pescatarian']);
    expect(options.allergens).toHaveLength(14);
    expect(options.allergens[0]).toEqual({ code: 'gluten', name: 'Cereals containing gluten' });
    expect(options.price).toMatchObject({ min: 200, max: 3400, step: 100 });
    expect(options.price?.labels[800]).toBe('$8.00');
    expect(Object.keys(options.price?.labels ?? {})).toHaveLength(33);
  });

  it('names the allergens in Arabic and steps LBP by the rounding', () => {
    const options = menuFilterOptions(restaurant('LBP'), [dish(150_000), dish(400_000)], 'ar');
    expect(options.allergens[0]?.name).toBe('الحبوب التي تحتوي على الغلوتين');
    expect(options.price?.step).toBe(10_000);
  });

  it('has no slider when every dish costs the same', () => {
    expect(menuFilterOptions(restaurant('USD'), [dish(500), dish(500)], 'en').price).toBeNull();
  });
});

describe('initialMenuFilters', () => {
  const options = menuFilterOptions(restaurant('USD'), [dish(200, ['vegan']), dish(3400)], 'en');

  it('reads the address', () => {
    expect(
      initialMenuFilters(
        { diet: 'vegan', avoid: ['tree_nuts', 'milk'], max: '800', spice: '0' },
        options,
      ),
    ).toEqual({ diets: ['vegan'], avoid: ['milk', 'tree_nuts'], maxPrice: 800, maxSpice: 0 });
  });

  it("treats the slider's top as no limit (a form with no JavaScript always sends it)", () => {
    expect(initialMenuFilters({ max: '3400' }, options)).toEqual(NO_FILTERS);
    expect(initialMenuFilters({ max: '9900' }, options)).toEqual(NO_FILTERS);
    expect(initialMenuFilters({ max: '500', spice: '' }, options).maxPrice).toBe(500);
  });
});
