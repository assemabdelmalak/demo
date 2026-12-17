import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES } from '@radd/shared';
import {
  type FilterSnapshotGroup,
  filterFacts,
  filterMenu,
  type MenuFilters,
  NO_FILTERS,
} from '@radd/shared/search';

import { SEED_DISHES, SEED_GROUPS, type SeedDish } from './data.js';
import { allergenStatuses } from './rows.js';

/**
 * The diner's menu filters (P3-T05.b, ALLERGEN_SAFETY §4) against the seed's own allergen
 * statuses, published the way the snapshot publishes them: a dish without a standing confirmation
 * shows every allergen as unknown, and an option whose impact is not confirmed adds nothing and
 * says so (`addsConfirmed: false`). The browser tests run the same rules over the real published
 * menu.
 */

const groups: Record<string, FilterSnapshotGroup> = Object.fromEntries(
  SEED_GROUPS.map((group) => [
    group.key,
    {
      min: group.minSelect,
      options: group.options.map((option) => ({
        addsAllergens: option.impactConfirmed ? option.addsAllergens : [],
        addsConfirmed: option.impactConfirmed,
      })),
    },
  ]),
);

const facts = (dish: SeedDish) =>
  filterFacts(
    {
      price: dish.priceMinor,
      variants: (dish.variants ?? []).map((variant) => ({ price: variant.priceMinor })),
      spice: dish.spiceLevel ?? null,
      diets: dish.dietTags,
      modifierGroupIds: dish.groups,
      allergens: {
        confirmedAt: dish.confirmed ? '2026-11-01T09:00:00.000Z' : null,
        statuses: dish.confirmed
          ? allergenStatuses(dish)
          : Object.fromEntries(ALLERGEN_CODES.map((code) => [code, 'unknown' as const])),
      },
    },
    groups,
  );

const run = (filters: Partial<MenuFilters>) => {
  const result = filterMenu(SEED_DISHES, facts, { ...NO_FILTERS, ...filters });
  return {
    matches: result.matches.map(({ dish }) => dish.key),
    extrasAdd: result.matches.filter((match) => match.extrasAdd).map(({ dish }) => dish.key),
    notConfirmed: result.notConfirmed.map((dish) => dish.key),
    hidden: result.hidden,
  };
};

describe('menu filters over the seed (AS §4)', () => {
  it('excluding tree nuts never lists Muhammara or Kibbeh, and lists Vine leaves as not confirmed', () => {
    const result = run({ avoid: ['tree_nuts'] });
    expect(result.matches).not.toContain('muhammara');
    expect(result.notConfirmed).not.toContain('muhammara');
    expect(result.matches).not.toContain('fried-kibbeh');
    expect(result.notConfirmed).not.toContain('fried-kibbeh');
    expect(result.notConfirmed).toContain('vine-leaves');
    expect(result.matches).not.toContain('vine-leaves');
  });

  it('sorts every seeded dish for tree nuts exactly as SEED_DATA implies', () => {
    expect(run({ avoid: ['tree_nuts'] })).toEqual({
      matches: [
        'hummus',
        'moutabal',
        'labneh',
        'batata-harra',
        'falafel',
        'grilled-halloumi',
        'fattoush',
        'tabbouleh',
        'zaatar-manoushe',
        'cheese-manoushe',
        'lemonade',
        'ayran',
        'arak',
      ],
      extrasAdd: [],
      // Never confirmed, or an option (side, extra toum, sugar) whose impact is not confirmed.
      notConfirmed: [
        'vine-leaves',
        'sujuk',
        'shish-taouk',
        'kafta',
        'mixed-grill',
        'lahm-bi-ajeen',
        'lebanese-coffee',
      ],
      hidden: 8,
    });
  });

  it('hides "may contain" too, and flags a skippable extra that adds the allergen', () => {
    const gluten = run({ avoid: ['gluten'] });
    expect(gluten.matches).not.toContain('batata-harra'); // may contain (shared fryer)
    expect(gluten.matches).not.toContain('falafel');
    // Hummus, moutabal and labneh are gluten-free; their optional bread basket is not.
    expect(gluten.extrasAdd).toEqual(['hummus', 'moutabal', 'labneh']);
    // The halloumi option on the salads adds milk, and its impact is confirmed.
    expect(run({ avoid: ['milk'] }).extrasAdd).toEqual(['fattoush', 'tabbouleh']);
  });

  it('an allergen the restaurant left unknown on a confirmed dish is not a match', () => {
    const sulphites = run({ avoid: ['sulphites'] });
    expect(sulphites.notConfirmed).toContain('arak');
    expect(sulphites.matches).not.toContain('jallab'); // may contain
    expect(sulphites.notConfirmed).not.toContain('jallab');
  });

  it('every dish lands in exactly one place for every single allergen', () => {
    for (const code of ALLERGEN_CODES) {
      const result = run({ avoid: [code] });
      expect(result.matches.length + result.notConfirmed.length + result.hidden).toBe(
        SEED_DISHES.length,
      );
    }
  });

  it('diets, price and spice', () => {
    expect(run({ diets: ['vegan'] }).matches).toEqual(
      SEED_DISHES.filter((dish) => dish.dietTags.includes('vegan')).map((dish) => dish.key),
    );
    const vegetarian = run({ diets: ['vegetarian'] }).matches;
    expect(vegetarian).toContain('hummus');
    expect(vegetarian).toContain('knefeh');
    expect(vegetarian).not.toContain('kafta');
    // The mixed grill's cheaper size is $18.00.
    expect(run({ maxPrice: 1800 }).matches).toContain('mixed-grill');
    expect(run({ maxPrice: 1799 }).matches).not.toContain('mixed-grill');
    expect(run({ maxSpice: 0 }).matches).not.toContain('muhammara');
    expect(run({ maxSpice: 1 }).matches).toContain('muhammara');
    expect(run({ maxSpice: 1 }).matches).not.toContain('spicy-fish');
  });
});
