import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES, type AllergenCode, type AllergenStatus } from '../enums.js';
import {
  allergenFit,
  type FilterFacts,
  filterFacts,
  filterMenu,
  fitsDiet,
  hasFilters,
  menuFilterParams,
  type MenuFilters,
  NO_FILTERS,
  offeredDiets,
  parseMenuFilters,
  priceSliderRange,
} from './filters.js';

const confirmed = (statuses: Partial<Record<AllergenCode, AllergenStatus>>) => ({
  confirmed: true,
  statuses: Object.fromEntries(
    ALLERGEN_CODES.map((code) => [code, statuses[code] ?? 'free']),
  ) as Record<AllergenCode, AllergenStatus>,
});
const never = {
  confirmed: false,
  statuses: Object.fromEntries(ALLERGEN_CODES.map((code) => [code, 'unknown'])) as Record<
    AllergenCode,
    AllergenStatus
  >,
};

const dish = (overrides: Partial<FilterFacts> = {}): FilterFacts => ({
  diets: [],
  spice: 0,
  fromPrice: 500,
  allergens: confirmed({}),
  groups: [],
  ...overrides,
});

// The seed's option groups as published (SEED_DATA): G2, G3 and G5 are not confirmed.
const G1 = {
  min: 0,
  options: [
    { addsAllergens: [], addsConfirmed: true },
    { addsAllergens: ['milk' as const], addsConfirmed: true },
  ],
};
const G2 = {
  min: 1,
  options: [
    { addsAllergens: [], addsConfirmed: false },
    { addsAllergens: [], addsConfirmed: false },
  ],
};
const G4 = { min: 0, options: [{ addsAllergens: ['gluten' as const], addsConfirmed: true }] };

describe('allergenFit (ALLERGEN_SAFETY §4)', () => {
  it('matches every dish when no allergen is excluded', () => {
    expect(allergenFit(dish({ allergens: never }), [])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: false,
    });
  });

  it('matches only dishes confirmed free of every excluded allergen', () => {
    const hummus = dish({ allergens: confirmed({ sesame: 'contains' }) });
    expect(allergenFit(hummus, ['tree_nuts'])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: false,
    });
    expect(allergenFit(hummus, ['tree_nuts', 'milk'])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: false,
    });
  });

  it('hides a dish that contains or may contain an excluded allergen', () => {
    const muhammara = dish({
      allergens: confirmed({ tree_nuts: 'contains', gluten: 'contains', sesame: 'may_contain' }),
    });
    expect(allergenFit(muhammara, ['tree_nuts'])).toEqual({ kind: 'hidden' });
    expect(allergenFit(muhammara, ['sesame'])).toEqual({ kind: 'hidden' });
    expect(allergenFit(muhammara, ['milk', 'sesame'])).toEqual({ kind: 'hidden' });
  });

  it('lists a dish never confirmed as not confirmed, whatever its stored statuses', () => {
    expect(allergenFit(dish({ allergens: never }), ['tree_nuts'])).toEqual({
      kind: 'notConfirmed',
    });
    // Statuses that look free do not count without the confirmation.
    const unconfirmed = { confirmed: false, statuses: confirmed({}).statuses };
    expect(allergenFit(dish({ allergens: unconfirmed }), ['tree_nuts'])).toEqual({
      kind: 'notConfirmed',
    });
  });

  it('lists a dish with an unknown excluded allergen as not confirmed', () => {
    const kaftaBase = dish({ allergens: confirmed({ mustard: 'unknown' }) });
    expect(allergenFit(kaftaBase, ['mustard'])).toEqual({ kind: 'notConfirmed' });
    expect(allergenFit(kaftaBase, ['tree_nuts'])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: false,
    });
  });

  it('a missing status counts as unknown', () => {
    const partial = dish({ allergens: { confirmed: true, statuses: { gluten: 'free' } } });
    expect(allergenFit(partial, ['gluten'])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: false,
    });
    expect(allergenFit(partial, ['milk'])).toEqual({ kind: 'notConfirmed' });
  });

  it("counts an option's unconfirmed impact as not confirmed for the dish", () => {
    const kafta = dish({ allergens: confirmed({ mustard: 'unknown' }), groups: [G2] });
    expect(allergenFit(kafta, ['tree_nuts'])).toEqual({ kind: 'notConfirmed' });
    // Contains still wins over a doubt.
    const mixedGrill = dish({ allergens: confirmed({ milk: 'may_contain' }), groups: [G2] });
    expect(allergenFit(mixedGrill, ['milk'])).toEqual({ kind: 'hidden' });
  });

  it('keeps a dish whose optional extra adds an excluded allergen, and says so', () => {
    const hummus = dish({ allergens: confirmed({ sesame: 'contains' }), groups: [G4] });
    expect(allergenFit(hummus, ['gluten'])).toEqual({
      kind: 'match',
      extrasAdd: true,
      everyChoiceAdds: false,
    });
    expect(allergenFit(hummus, ['milk'])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: false,
    });
  });

  it('lists a dish whose required choice adds an excluded allergen in every option, with its note', () => {
    // The owner's choice (2026-12-12, ADR-054): listed with "Every choice … contains", not hidden.
    const required = {
      min: 1,
      options: [
        { addsAllergens: ['milk' as const], addsConfirmed: true },
        { addsAllergens: ['milk' as const, 'eggs' as const], addsConfirmed: true },
      ],
    };
    expect(allergenFit(dish({ groups: [required] }), ['milk'])).toEqual({
      kind: 'match',
      extrasAdd: false,
      everyChoiceAdds: true,
    });
    // One option leaves eggs out, so eggs come from a choice the diner can avoid.
    expect(allergenFit(dish({ groups: [required] }), ['eggs'])).toEqual({
      kind: 'match',
      extrasAdd: true,
      everyChoiceAdds: false,
    });
    // Both notes when an optional extra adds another excluded allergen too.
    expect(allergenFit(dish({ groups: [required, G4] }), ['milk', 'gluten'])).toEqual({
      kind: 'match',
      extrasAdd: true,
      everyChoiceAdds: true,
    });
    // An optional group that always adds it is an extra, not a required choice.
    expect(allergenFit(dish({ groups: [{ ...required, min: 0 }] }), ['milk'])).toEqual({
      kind: 'match',
      extrasAdd: true,
      everyChoiceAdds: false,
    });
    // The dish's own statuses still decide first.
    expect(
      allergenFit(dish({ allergens: confirmed({ milk: 'contains' }), groups: [required] }), [
        'milk',
      ]),
    ).toEqual({ kind: 'hidden' });
    expect(
      allergenFit(dish({ allergens: confirmed({ milk: 'unknown' }), groups: [required] }), [
        'milk',
      ]),
    ).toEqual({ kind: 'notConfirmed' });
  });

  it('never makes a match of a dish with any doubt (property)', () => {
    const status = fc.constantFrom<AllergenStatus>('contains', 'may_contain', 'free', 'unknown');
    const statuses = fc.dictionary(fc.constantFrom(...ALLERGEN_CODES), status);
    const option = fc.record({
      addsAllergens: fc.uniqueArray(fc.constantFrom(...ALLERGEN_CODES), { maxLength: 3 }),
      addsConfirmed: fc.boolean(),
    });
    const facts = fc.record({
      diets: fc.constant([]),
      spice: fc.constant(0),
      fromPrice: fc.constant(100),
      allergens: fc.record({ confirmed: fc.boolean(), statuses }),
      groups: fc.array(
        fc.record({ min: fc.integer({ min: 0, max: 1 }), options: fc.array(option) }),
        { maxLength: 3 },
      ),
    });
    const avoid = fc.uniqueArray(fc.constantFrom(...ALLERGEN_CODES), { minLength: 1 });
    fc.assert(
      fc.property(facts, avoid, (f, codes) => {
        const fit = allergenFit(f, codes);
        const anyBad = codes.some((code) => {
          const value = f.allergens.statuses[code];
          return f.allergens.confirmed && (value === 'contains' || value === 'may_contain');
        });
        if (anyBad) expect(fit.kind).toBe('hidden');
        if (fit.kind === 'match') {
          expect(f.allergens.confirmed).toBe(true);
          for (const code of codes) expect(f.allergens.statuses[code]).toBe('free');
          for (const group of f.groups) {
            for (const o of group.options) expect(o.addsConfirmed).toBe(true);
          }
          // Any option adding an excluded allergen is always told under the row.
          const adds = f.groups.some((group) =>
            group.options.some((o) => o.addsAllergens.some((code) => codes.includes(code))),
          );
          expect(fit.extrasAdd || fit.everyChoiceAdds).toBe(adds);
          const unavoidable = f.groups.some(
            (group) =>
              group.min > 0 &&
              group.options.length > 0 &&
              group.options.every((o) => o.addsAllergens.some((code) => codes.includes(code))),
          );
          expect(fit.everyChoiceAdds).toBe(unavoidable);
        }
      }),
    );
  });
});

describe('diets', () => {
  it('counts vegan dishes as vegetarian and pescatarian, and halal only when marked', () => {
    expect(fitsDiet({ diets: ['vegan'] }, 'vegetarian')).toBe(true);
    expect(fitsDiet({ diets: ['vegan'] }, 'pescatarian')).toBe(true);
    expect(fitsDiet({ diets: ['vegetarian'] }, 'vegan')).toBe(false);
    expect(fitsDiet({ diets: ['vegetarian'] }, 'pescatarian')).toBe(true);
    expect(fitsDiet({ diets: ['pescatarian'] }, 'vegetarian')).toBe(false);
    expect(fitsDiet({ diets: ['vegan'] }, 'halal')).toBe(false);
    expect(fitsDiet({ diets: ['halal', 'contains_pork'] }, 'halal')).toBe(true);
    expect(fitsDiet({ diets: ['alcohol'] }, 'vegan')).toBe(false);
  });

  it('offers only the diets some dish fits, in a fixed order', () => {
    expect(offeredDiets([{ diets: ['vegetarian'] }, { diets: ['alcohol'] }])).toEqual([
      'vegetarian',
      'pescatarian',
    ]);
    expect(offeredDiets([{ diets: ['halal'] }, { diets: ['vegan'] }])).toEqual([
      'vegetarian',
      'vegan',
      'pescatarian',
      'halal',
    ]);
    expect(offeredDiets([{ diets: [] }])).toEqual([]);
  });
});

describe('filterMenu', () => {
  const menu = [
    {
      id: 'hummus',
      facts: dish({ diets: ['vegan'], allergens: confirmed({ sesame: 'contains' }) }),
    },
    { id: 'vine', facts: dish({ diets: ['vegan'], fromPrice: 600, allergens: never }) },
    {
      id: 'muhammara',
      facts: dish({
        diets: ['vegan'],
        spice: 1,
        fromPrice: 600,
        allergens: confirmed({ tree_nuts: 'contains', gluten: 'contains', sesame: 'may_contain' }),
      }),
    },
    {
      id: 'labneh',
      facts: dish({
        diets: ['vegetarian'],
        fromPrice: 450,
        allergens: confirmed({ milk: 'contains' }),
      }),
    },
    {
      id: 'batata',
      facts: dish({ diets: ['vegan'], spice: 2, allergens: confirmed({ gluten: 'may_contain' }) }),
    },
    {
      id: 'grill',
      facts: dish({ fromPrice: 1800, allergens: confirmed({ milk: 'may_contain' }), groups: [G2] }),
    },
    { id: 'fattoush', facts: dish({ diets: ['vegan'], fromPrice: 650, groups: [G1] }) },
  ];
  const run = (filters: Partial<MenuFilters>) => {
    const result = filterMenu(menu, (d) => d.facts, { ...NO_FILTERS, ...filters });
    return {
      matches: result.matches.map(({ dish: d }) => d.id),
      notConfirmed: result.notConfirmed.map((d) => d.id),
      hidden: result.hidden,
    };
  };

  it('keeps every dish, in order, with no filters', () => {
    expect(run({}).matches).toEqual(menu.map((d) => d.id));
  });

  it('groups by AS §4 when allergens are excluded', () => {
    expect(run({ avoid: ['tree_nuts'] })).toEqual({
      matches: ['hummus', 'labneh', 'batata', 'fattoush'],
      notConfirmed: ['vine', 'grill'],
      hidden: 1,
    });
  });

  it('combines diets, price and spice before the allergen rule', () => {
    expect(run({ diets: ['vegan'], avoid: ['tree_nuts'] })).toEqual({
      matches: ['hummus', 'batata', 'fattoush'],
      notConfirmed: ['vine'],
      hidden: 1,
    });
    expect(run({ maxPrice: 500 }).matches).toEqual(['hummus', 'labneh', 'batata']);
    expect(run({ maxSpice: 0 }).matches).toEqual(['hummus', 'vine', 'labneh', 'grill', 'fattoush']);
    expect(run({ maxSpice: 1, diets: ['vegetarian'] }).matches).toEqual([
      'hummus',
      'vine',
      'muhammara',
      'labneh',
      'fattoush',
    ]);
  });

  it('says whether any filter is on', () => {
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, maxSpice: 0 })).toBe(true);
    expect(hasFilters({ ...NO_FILTERS, avoid: ['milk'] })).toBe(true);
  });
});

describe('the address', () => {
  it('reads known values only, in a fixed order, without repeats', () => {
    expect(
      parseMenuFilters({
        diet: ['vegan', 'keto', 'vegan', 'vegetarian'],
        avoid: ['sesame', 'tree_nuts', 'nuts', 'sesame'],
        max: '800',
        spice: '1',
      }),
    ).toEqual({
      diets: ['vegetarian', 'vegan'],
      avoid: ['tree_nuts', 'sesame'],
      maxPrice: 800,
      maxSpice: 1,
    });
  });

  it('drops bad prices and spice levels', () => {
    for (const max of ['0', '-5', '1.5', 'abc', '', '99999999999999']) {
      expect(parseMenuFilters({ max }).maxPrice).toBeNull();
    }
    for (const spice of ['3', '-1', 'x', '']) {
      expect(parseMenuFilters({ spice }).maxSpice).toBeNull();
    }
    expect(parseMenuFilters({})).toEqual(NO_FILTERS);
  });

  it('writes what it reads (property)', () => {
    const filters = fc.record({
      diets: fc.subarray(['vegetarian', 'vegan', 'pescatarian', 'halal'] as const),
      avoid: fc.subarray([...ALLERGEN_CODES]),
      maxPrice: fc.option(fc.integer({ min: 1, max: 10_000_000 }), { nil: null }),
      maxSpice: fc.option(fc.constantFrom(0 as const, 1 as const, 2 as const), { nil: null }),
    });
    fc.assert(
      fc.property(filters, (value) => {
        const params: Record<string, string[]> = {};
        for (const [key, entry] of menuFilterParams(value)) (params[key] ??= []).push(entry);
        expect(parseMenuFilters(params)).toEqual(value);
      }),
    );
  });
});

describe('priceSliderRange', () => {
  it('spans the menu in round steps of at least the floor', () => {
    // The seed: $2.00 to $34.00 (the mixed grill for two), 50-cent floor.
    expect(priceSliderRange([200, 250, 450, 1800, 3400], 50)).toEqual({
      min: 200,
      max: 3400,
      step: 100,
    });
    expect(priceSliderRange([400, 650], 50)).toEqual({ min: 400, max: 650, step: 50 });
    // LBP, rounded to 5,000 pounds.
    expect(priceSliderRange([150_000, 2_900_000], 5000)).toEqual({
      min: 100_000,
      max: 2_900_000,
      step: 100_000,
    });
  });

  it('has no range when there is nothing to choose between', () => {
    expect(priceSliderRange([], 50)).toBeNull();
    expect(priceSliderRange([500, 500, 0], 50)).toBeNull();
  });

  it('never starts at 0', () => {
    expect(priceSliderRange([10, 5000], 50)?.min).toBe(200);
  });
});

describe('filterFacts', () => {
  it('reads a published dish and its groups', () => {
    const facts = filterFacts(
      {
        price: 0,
        variants: [{ price: 3400 }, { price: 1800 }],
        spice: null,
        diets: ['vegan'],
        modifierGroupIds: ['g2', 'missing'],
        allergens: { confirmedAt: '2026-12-01T10:00:00.000Z', statuses: { milk: 'may_contain' } },
      },
      { g2: G2 },
    );
    expect(facts.fromPrice).toBe(1800);
    expect(facts.spice).toBe(0);
    expect(facts.allergens.confirmed).toBe(true);
    expect(facts.groups[0]).toEqual(G2);
    // A group the version does not hold counts as an unconfirmed option.
    expect(facts.groups[1]).toEqual({
      min: 0,
      options: [{ addsAllergens: [], addsConfirmed: false }],
    });
  });
});
