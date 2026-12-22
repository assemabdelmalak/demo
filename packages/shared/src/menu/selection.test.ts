import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  defaultSelection,
  type DishSelection,
  optionGroupRule,
  requiredChoiceSoldOut,
  type SelectableDish,
  selectableDish,
  selectionPrice,
  toggleOption,
  unfillableRequiredGroups,
  unmeetableRequiredChoices,
  validateOptionSelection,
} from './selection.js';
import { type MenuSnapshotContent } from './snapshot.js';

// Shaped like the seed (SEED_DATA): Fattoush with G1 "Add protein" (0–1), the mixed grill with
// sizes, G2 "Side" (exactly 1, Fries by default) and G3 "Extra toum" (0–1), and a made-up group
// of up to two dips.
const G1 = {
  id: 'g1',
  min: 0,
  max: 1,
  options: [
    { id: 'chicken', delta: 300, default: false },
    { id: 'halloumi', delta: 250, default: false },
  ],
};
const G2 = {
  id: 'g2',
  min: 1,
  max: 1,
  options: [
    { id: 'fries', delta: 0, default: true },
    { id: 'salad', delta: 0, default: false },
  ],
};
const G3 = { id: 'g3', min: 0, max: 1, options: [{ id: 'toum', delta: 100, default: false }] };
const DIPS = {
  id: 'dips',
  min: 0,
  max: 2,
  options: [
    { id: 'hummus', delta: 150, default: true },
    { id: 'moutabal', delta: 150, default: false },
    { id: 'labneh', delta: 200, default: false },
  ],
};

const fattoush: SelectableDish = { price: 650, variants: [], groups: [G1] };
const mixedGrill: SelectableDish = {
  price: 1800,
  variants: [
    { id: 'one', price: 1800, default: true },
    { id: 'two', price: 3400, default: false },
  ],
  groups: [G2, G3],
};
const mezze: SelectableDish = { price: 900, variants: [], groups: [DIPS] };

const pick = (optionIds: string[], variantId: string | null = null): DishSelection => ({
  variantId,
  optionIds,
});

describe('validateOptionSelection', () => {
  it('accepts Fattoush with no protein, or with one', () => {
    expect(validateOptionSelection(fattoush, pick([]))).toEqual([]);
    expect(validateOptionSelection(fattoush, pick(['chicken']))).toEqual([]);
  });

  it('refuses two choices in a group of one', () => {
    expect(validateOptionSelection(fattoush, pick(['chicken', 'halloumi']))).toEqual([
      { code: 'too_many', groupId: 'g1', max: 1 },
    ]);
  });

  it('needs a side for the grill, and a size', () => {
    expect(validateOptionSelection(mixedGrill, pick([]))).toEqual([
      { code: 'variant_required' },
      { code: 'too_few', groupId: 'g2', min: 1 },
    ]);
    expect(validateOptionSelection(mixedGrill, pick(['salad', 'toum'], 'two'))).toEqual([]);
  });

  it('refuses a size the dish does not have, and any size on a dish without sizes', () => {
    expect(validateOptionSelection(mixedGrill, pick(['fries'], 'three'))).toEqual([
      { code: 'unknown_variant', variantId: 'three' },
    ]);
    expect(validateOptionSelection(fattoush, pick([], 'one'))).toEqual([
      { code: 'unknown_variant', variantId: 'one' },
    ]);
  });

  it('refuses an option of another dish and an option chosen twice', () => {
    expect(validateOptionSelection(fattoush, pick(['toum']))).toEqual([
      { code: 'unknown_option', optionId: 'toum' },
    ]);
    expect(validateOptionSelection(mezze, pick(['hummus', 'hummus']))).toEqual([
      { code: 'duplicate_option', optionId: 'hummus' },
    ]);
  });

  it('allows up to the maximum in a larger group and no more', () => {
    expect(validateOptionSelection(mezze, pick(['hummus', 'labneh']))).toEqual([]);
    expect(validateOptionSelection(mezze, pick(['hummus', 'moutabal', 'labneh']))).toEqual([
      { code: 'too_many', groupId: 'dips', max: 2 },
    ]);
  });

  it('refuses an option switched off, which still counts toward the group', () => {
    const off = new Set(['fries']);
    expect(validateOptionSelection(mixedGrill, pick(['fries'], 'one'), off)).toEqual([
      { code: 'option_unavailable', groupId: 'g2', optionId: 'fries' },
    ]);
    expect(validateOptionSelection(mixedGrill, pick(['salad'], 'one'), off)).toEqual([]);
  });
});

describe('defaultSelection', () => {
  it('starts with the default size and the default options', () => {
    expect(defaultSelection(mixedGrill)).toEqual(pick(['fries'], 'one'));
    expect(defaultSelection(fattoush)).toEqual(pick([]));
    expect(defaultSelection(mezze)).toEqual(pick(['hummus']));
  });

  it('takes the first size when none is the default', () => {
    const noDefault = {
      ...mixedGrill,
      variants: mixedGrill.variants.map((v) => ({ ...v, default: false })),
    };
    expect(defaultSelection(noDefault).variantId).toBe('one');
  });

  it('leaves out a default that is switched off, so a required group asks to choose', () => {
    const start = defaultSelection(mixedGrill, new Set(['fries']));
    expect(start).toEqual(pick([], 'one'));
    expect(validateOptionSelection(mixedGrill, start, new Set(['fries']))).toEqual([
      { code: 'too_few', groupId: 'g2', min: 1 },
    ]);
  });

  it('never preselects more than a group allows', () => {
    const greedy = {
      ...mezze,
      groups: [{ ...DIPS, options: DIPS.options.map((o) => ({ ...o, default: true })) }],
    };
    expect(defaultSelection(greedy).optionIds).toEqual(['hummus', 'moutabal']);
  });
});

describe('unfillableRequiredGroups and requiredChoiceSoldOut', () => {
  it('stops the grill when every side is switched off, and not before', () => {
    expect(requiredChoiceSoldOut(mixedGrill, new Set(['fries']))).toBe(false);
    expect(unfillableRequiredGroups(mixedGrill, new Set(['fries', 'salad']))).toEqual(['g2']);
    expect(requiredChoiceSoldOut(mixedGrill, new Set(['fries', 'salad']))).toBe(true);
  });

  it('never stops a dish for an optional group, even with all its options off', () => {
    expect(requiredChoiceSoldOut(fattoush, new Set(['chicken', 'halloumi']))).toBe(false);
    expect(requiredChoiceSoldOut(mixedGrill, new Set(['toum']))).toBe(false);
    expect(requiredChoiceSoldOut(mixedGrill)).toBe(false);
  });

  it('stops a dish when fewer options are left than the group needs', () => {
    const twoOf: SelectableDish = { price: 900, variants: [], groups: [{ ...DIPS, min: 2 }] };
    expect(requiredChoiceSoldOut(twoOf, new Set(['hummus']))).toBe(false);
    expect(unfillableRequiredGroups(twoOf, new Set(['hummus', 'labneh']))).toEqual(['dips']);
  });

  it('ignores switched-off options of other dishes', () => {
    expect(requiredChoiceSoldOut(mixedGrill, new Set(['chicken', 'halloumi', 'hummus']))).toBe(
      false,
    );
  });

  it('is true exactly when no choice of the options left can be ordered', () => {
    const group = fc.record({
      size: fc.integer({ min: 1, max: 4 }),
      min: fc.integer({ min: 0, max: 3 }),
      off: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
    });
    fc.assert(
      fc.property(fc.array(group, { minLength: 1, maxLength: 3 }), (specs) => {
        const groups = specs.map((spec, g) => ({
          id: `g${String(g)}`,
          min: Math.min(spec.min, spec.size),
          max: spec.size,
          options: Array.from({ length: spec.size }, (_, o) => ({
            id: `g${String(g)}o${String(o)}`,
            delta: 0,
            default: false,
          })),
        }));
        const off = new Set(
          specs.flatMap((spec, g) =>
            groups[g]!.options.filter((_, o) => spec.off[o]).map((option) => option.id),
          ),
        );
        const dish: SelectableDish = { price: 100, variants: [], groups };
        // The best a diner can do: as many of the options left as each group allows.
        const best = pick(
          groups.flatMap((g) =>
            g.options
              .filter((option) => !off.has(option.id))
              .slice(0, g.max)
              .map((option) => option.id),
          ),
        );
        const orderable = validateOptionSelection(dish, best, off).length === 0;
        expect(requiredChoiceSoldOut(dish, off)).toBe(!orderable);
      }),
    );
  });
});

describe('selectionPrice', () => {
  it('adds the chosen options to the dish price', () => {
    expect(selectionPrice(fattoush, pick([]))).toBe(650);
    expect(selectionPrice(fattoush, pick(['chicken']))).toBe(950);
    expect(selectionPrice(fattoush, pick(['halloumi']))).toBe(900);
  });

  it("uses the chosen size's price", () => {
    expect(selectionPrice(mixedGrill, pick(['fries'], 'one'))).toBe(1800);
    expect(selectionPrice(mixedGrill, pick(['salad', 'toum'], 'two'))).toBe(3500);
  });

  it('counts an option once and ignores options of other dishes', () => {
    expect(selectionPrice(mezze, pick(['hummus', 'hummus', 'chicken']))).toBe(1050);
  });

  it('is the dish price plus every chosen delta, whatever is chosen', () => {
    const options = DIPS.options;
    fc.assert(
      fc.property(fc.subarray(options), (chosen) => {
        const expected = 900 + chosen.reduce((sum, option) => sum + option.delta, 0);
        expect(selectionPrice(mezze, pick(chosen.map((option) => option.id)))).toBe(expected);
      }),
    );
  });
});

describe('toggleOption', () => {
  it('replaces the choice in a group of one, and clears it when unticked', () => {
    const chicken = toggleOption(fattoush, pick([]), 'chicken', true);
    expect(chicken.optionIds).toEqual(['chicken']);
    expect(toggleOption(fattoush, chicken, 'halloumi', true).optionIds).toEqual(['halloumi']);
    expect(toggleOption(fattoush, chicken, 'chicken', false).optionIds).toEqual([]);
  });

  it('adds and removes in a larger group, keeps the group order and stops at the maximum', () => {
    const two = toggleOption(mezze, pick(['hummus']), 'labneh', true);
    expect(two.optionIds).toEqual(['hummus', 'labneh']);
    expect(toggleOption(mezze, two, 'moutabal', true)).toBe(two);
    expect(toggleOption(mezze, two, 'hummus', false).optionIds).toEqual(['labneh']);
    const reordered = toggleOption(mezze, pick(['labneh']), 'hummus', true);
    expect(reordered.optionIds).toEqual(['hummus', 'labneh']);
  });

  it('leaves the other groups and the size alone', () => {
    const start = pick(['fries', 'toum'], 'two');
    expect(toggleOption(mixedGrill, start, 'salad', true)).toEqual(pick(['toum', 'salad'], 'two'));
  });

  it('ignores an option of another dish', () => {
    const start = pick([]);
    expect(toggleOption(fattoush, start, 'toum', true)).toBe(start);
  });

  it('never makes a selection that breaks a group maximum', () => {
    const ids = DIPS.options.map((option) => option.id);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom(...ids), fc.boolean()), { maxLength: 20 }),
        (steps) => {
          const end = steps.reduce(
            (selection, [id, checked]) => toggleOption(mezze, selection, id, checked),
            pick([]),
          );
          expect(validateOptionSelection(mezze, end)).toEqual([]);
        },
      ),
    );
  });
});

describe('optionGroupRule', () => {
  it.each([
    [0, 1, { kind: 'optional' }],
    [0, 3, { kind: 'upTo', max: 3 }],
    [1, 1, { kind: 'exactly', count: 1 }],
    [2, 2, { kind: 'exactly', count: 2 }],
    [1, 3, { kind: 'between', min: 1, max: 3 }],
  ])('%i to %i', (min, max, rule) => {
    expect(optionGroupRule({ min, max })).toEqual(rule);
  });
});

describe('selectableDish', () => {
  const text = (en: string) => ({ en });
  const allergens = { confirmedAt: null, statuses: {}, notes: {} };
  const snapshot = {
    items: {
      d1: {
        price: 650,
        variants: [{ id: 'v1', name: text('Large'), price: 900, default: true }],
        modifierGroupIds: ['g1', 'missing'],
        allergens,
      },
    },
    modifierGroups: {
      g1: {
        id: 'g1',
        token: 'G1',
        name: text('Add protein'),
        min: 0,
        max: 1,
        options: [
          {
            id: 'o1',
            name: text('Chicken'),
            delta: 300,
            default: false,
            addsAllergens: [],
            addsConfirmed: true,
          },
        ],
      },
    },
  } as unknown as Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>;

  it("takes the dish's price, sizes and groups, and leaves out a group the menu lacks", () => {
    expect(selectableDish(snapshot, 'd1')).toEqual({
      price: 650,
      variants: [{ id: 'v1', price: 900, default: true }],
      groups: [{ id: 'g1', min: 0, max: 1, options: [{ id: 'o1', delta: 300, default: false }] }],
    });
  });

  it('is null for a dish the menu does not have', () => {
    expect(selectableDish(snapshot, 'nope')).toBeNull();
    expect(selectableDish(snapshot, 'toString')).toBeNull();
  });
});

describe('unmeetableRequiredChoices', () => {
  const text = (en: string) => ({ en });
  const allergens = { confirmedAt: null, statuses: {}, notes: {} };
  const option = (id: string) => ({
    id,
    name: text(id),
    delta: 0,
    default: false,
    addsAllergens: [],
    addsConfirmed: true,
  });
  const group = (id: string, min: number, max: number, options: string[]) => ({
    id,
    token: id,
    name: text(id),
    min,
    max,
    options: options.map(option),
  });
  const dish = (modifierGroupIds: string[]) => ({
    price: 500,
    variants: [],
    modifierGroupIds,
    allergens,
  });
  // The grill needs one side and one sauce; the wrap needs two of three dips; fattoush's protein
  // is optional.
  const snapshot = {
    items: {
      grill: dish(['side', 'sauce']),
      wrap: dish(['dips']),
      fattoush: dish(['protein']),
    },
    modifierGroups: {
      side: group('side', 1, 1, ['fries', 'salad']),
      sauce: group('sauce', 1, 1, ['toum']),
      dips: group('dips', 2, 2, ['hummus', 'mtabbal', 'muhammara']),
      protein: group('protein', 0, 1, ['chicken']),
    },
  } as unknown as Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>;

  it('lists nothing while every required group can be filled', () => {
    expect(unmeetableRequiredChoices(snapshot)).toEqual([]);
    expect(unmeetableRequiredChoices(snapshot, new Set(['fries', 'hummus', 'chicken']))).toEqual(
      [],
    );
  });

  it('lists each dish with the groups that ran out, in menu order', () => {
    expect(
      unmeetableRequiredChoices(snapshot, new Set(['fries', 'salad', 'toum', 'hummus', 'mtabbal'])),
    ).toEqual([
      { itemId: 'grill', groupIds: ['side', 'sauce'] },
      { itemId: 'wrap', groupIds: ['dips'] },
    ]);
  });

  it('never lists an optional group, however sold out', () => {
    expect(unmeetableRequiredChoices(snapshot, new Set(['chicken']))).toEqual([]);
  });

  it('leaves out a dish that is switched off itself', () => {
    expect(unmeetableRequiredChoices(snapshot, new Set(['toum']), new Set(['grill']))).toEqual([]);
  });

  it('agrees with requiredChoiceSoldOut for every dish and any 86 set', () => {
    const optionIds = ['fries', 'salad', 'toum', 'hummus', 'mtabbal', 'muhammara', 'chicken'];
    fc.assert(
      fc.property(fc.subarray(optionIds), (off) => {
        const unavailable = new Set(off);
        const listed = new Set(
          unmeetableRequiredChoices(snapshot, unavailable).map((entry) => entry.itemId),
        );
        for (const itemId of Object.keys(snapshot.items)) {
          const selectable = selectableDish(snapshot, itemId);
          expect(selectable).not.toBeNull();
          if (!selectable) continue;
          expect(listed.has(itemId)).toBe(requiredChoiceSoldOut(selectable, unavailable));
        }
      }),
    );
  });
});
