import { describe, expect, it } from 'vitest';

import {
  ALLERGEN_CODES,
  defaultSelection,
  type MenuSnapshotContent,
  selectionPrice,
} from '@radd/shared';

import { dishDetail, optionImpact } from './dish-detail';

const CAT = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const SALAD = '0199f2a4-5b6c-7d8e-9f01-000000000011';
const GRILL = '0199f2a4-5b6c-7d8e-9f01-000000000012';
const G1 = '0199f2a4-5b6c-7d8e-9f01-000000000021';
const G2 = '0199f2a4-5b6c-7d8e-9f01-000000000022';
const CHICKEN = '0199f2a4-5b6c-7d8e-9f01-000000000031';
const HALLOUMI = '0199f2a4-5b6c-7d8e-9f01-000000000032';
const FRIES = '0199f2a4-5b6c-7d8e-9f01-000000000033';
const SALAD_SIDE = '0199f2a4-5b6c-7d8e-9f01-000000000034';

const unknown = Object.fromEntries(ALLERGEN_CODES.map((code) => [code, 'unknown']));
const allergens = { confirmedAt: null, statuses: unknown, notes: {} };
const ingredient = (n: number, en: string, ar: string, key: boolean, removable: boolean) => ({
  id: `0199f2a4-5b6c-7d8e-9f01-0000000001${String(n).padStart(2, '0')}`,
  name: { en, ar },
  key,
  removable,
});

// Shaped like the seed (SEED_DATA): Fattoush with G1, a grill with sizes and G2. Only the fields
// the dish sheet reads.
const snapshot = {
  restaurant: {
    name: { en: 'Beit Radd' },
    defaultLocale: 'en',
    locales: ['en', 'ar'],
    timezone: 'Asia/Beirut',
    currency: { base: 'USD', showSecondary: true, rounding: { step: 5000, mode: 'nearest' } },
  },
  categories: [{ id: CAT, name: { en: 'Mains' }, description: null, itemIds: [SALAD, GRILL] }],
  items: {
    [SALAD]: {
      id: SALAD,
      name: { en: 'Fattoush', ar: 'فتّوش' },
      description: null,
      price: 650,
      variants: [],
      image: null,
      diets: ['vegan'],
      tags: [],
      spice: null,
      ingredients: [
        ingredient(1, 'lettuce', 'خس', true, false),
        ingredient(2, 'fried bread', 'خبز مقلي', true, true),
        ingredient(3, 'salt', 'ملح', false, false),
        ingredient(4, 'onion', 'بصل', false, true),
      ],
      modifierGroupIds: [G1],
      allergens,
    },
    [GRILL]: {
      id: GRILL,
      name: { en: 'Mixed grill', ar: 'Mixed grill' },
      description: null,
      price: 1800,
      variants: [
        { id: 'v1', name: { en: 'For one', ar: 'لشخص' }, price: 1800, default: true },
        { id: 'v2', name: { en: 'For two', ar: 'لشخصين' }, price: 3400, default: false },
      ],
      image: null,
      diets: [],
      tags: [],
      spice: null,
      ingredients: [],
      modifierGroupIds: [G2, 'missing'],
      allergens,
    },
  },
  modifierGroups: {
    [G1]: {
      id: G1,
      name: { en: 'Add protein', ar: 'أضف بروتين' },
      min: 0,
      max: 1,
      options: [
        {
          id: CHICKEN,
          name: { en: 'Chicken', ar: 'دجاج' },
          delta: 300,
          default: false,
          addsAllergens: [],
          addsConfirmed: true,
        },
        {
          id: HALLOUMI,
          name: { en: 'Halloumi', ar: 'حلّوم' },
          delta: 250,
          default: false,
          addsAllergens: ['milk'],
          addsConfirmed: true,
        },
      ],
    },
    [G2]: {
      id: G2,
      name: { en: 'Side' },
      min: 1,
      max: 1,
      options: [
        {
          id: FRIES,
          name: { en: 'Fries' },
          delta: 0,
          default: true,
          addsAllergens: [],
          addsConfirmed: false,
        },
        {
          id: SALAD_SIDE,
          name: { en: 'Salad' },
          delta: 0,
          default: false,
          addsAllergens: [],
          addsConfirmed: false,
        },
      ],
    },
  },
} as unknown as MenuSnapshotContent;

const NONE = new Set<string>();

describe('dishDetail', () => {
  it('gives Fattoush its other name, key ingredients and its optional protein', () => {
    const detail = dishDetail(snapshot, SALAD, 'en', 89_500, NONE);
    expect(detail?.dish.name).toBe('Fattoush');
    expect(detail?.otherName).toBe('فتّوش');
    // Key ingredients, and any the diner can ask to leave out; salt is neither.
    expect(detail?.ingredients.map(({ name, removable }) => [name, removable])).toEqual([
      ['lettuce', false],
      ['fried bread', true],
      ['onion', true],
    ]);
    expect(detail?.sizes).toEqual([]);
    expect(detail?.groups).toEqual([
      {
        id: G1,
        name: 'Add protein',
        rule: { kind: 'optional' },
        required: false,
        max: 1,
        single: true,
        options: [
          {
            id: CHICKEN,
            name: 'Chicken',
            extra: '+$3.00',
            soldOut: false,
            allergens: { kind: 'none' },
          },
          {
            id: HALLOUMI,
            name: 'Halloumi',
            extra: '+$2.50',
            soldOut: false,
            allergens: { kind: 'adds', allergens: [{ code: 'milk', name: 'Milk' }] },
          },
        ],
      },
    ]);
  });

  it('reads in Arabic with the English name under it, and Western digits in the prices', () => {
    const detail = dishDetail(snapshot, SALAD, 'ar', 89_500, NONE);
    expect(detail?.dish.name).toBe('فتّوش');
    expect(detail?.otherName).toBe('Fattoush');
    expect(detail?.groups[0]?.name).toBe('أضف بروتين');
    expect(detail?.groups[0]?.options[0]?.extra).toBe('+$3.00');
    expect(detail?.groups[0]?.options[1]?.allergens).toEqual({
      kind: 'adds',
      allergens: [{ code: 'milk', name: 'الحليب ومشتقاته' }],
    });
  });

  it('shows no other name when it reads the same', () => {
    expect(dishDetail(snapshot, GRILL, 'en', null, NONE)?.otherName).toBeNull();
  });

  it('lists sizes with both prices, and a required side with no extra price', () => {
    const detail = dishDetail(snapshot, GRILL, 'en', 89_500, NONE);
    expect(detail?.sizes).toEqual([
      { id: 'v1', name: 'For one', price: { primary: '$18.00', secondary: '1,610,000 LBP' } },
      { id: 'v2', name: 'For two', price: { primary: '$34.00', secondary: '3,045,000 LBP' } },
    ]);
    expect(
      detail?.groups.map(({ rule, required, options }) => ({ rule, required, options })),
    ).toEqual([
      {
        rule: { kind: 'exactly', count: 1 },
        required: true,
        options: [
          {
            id: FRIES,
            name: 'Fries',
            extra: null,
            soldOut: false,
            allergens: { kind: 'notConfirmed' },
          },
          {
            id: SALAD_SIDE,
            name: 'Salad',
            extra: null,
            soldOut: false,
            allergens: { kind: 'notConfirmed' },
          },
        ],
      },
    ]);
  });

  it('marks options the kitchen switched off, which the starting choice then leaves out', () => {
    const detail = dishDetail(snapshot, GRILL, 'en', null, new Set([FRIES]));
    expect(detail?.groups[0]?.options[0]?.soldOut).toBe(true);
    if (!detail) throw new Error('no dish');
    const start = defaultSelection(detail.selectable, new Set([FRIES]));
    expect(start).toEqual({ variantId: 'v1', optionIds: [] });
  });

  it("works the price out from the dish's own rules", () => {
    const detail = dishDetail(snapshot, SALAD, 'en', null, NONE);
    if (!detail) throw new Error('no dish');
    expect(selectionPrice(detail.selectable, { variantId: null, optionIds: [CHICKEN] })).toBe(950);
    expect(detail.currency.base).toBe('USD');
  });

  it('is null for a dish the menu does not have', () => {
    expect(dishDetail(snapshot, '0199f2a4-5b6c-7d8e-9f01-000000000099', 'en', null, NONE)).toBe(
      null,
    );
  });
});

describe('optionImpact', () => {
  it('says "not confirmed" whenever the owner has not confirmed, whatever the list holds', () => {
    expect(optionImpact({ addsAllergens: [], addsConfirmed: false }, 'en')).toEqual({
      kind: 'notConfirmed',
    });
    // The snapshot empties the list in this case; a list that slipped through is still not shown.
    expect(optionImpact({ addsAllergens: ['eggs'], addsConfirmed: false }, 'ar')).toEqual({
      kind: 'notConfirmed',
    });
  });

  it('shows nothing for a confirmed "adds none", and names what a confirmed option adds', () => {
    expect(optionImpact({ addsAllergens: [], addsConfirmed: true }, 'en')).toEqual({
      kind: 'none',
    });
    expect(optionImpact({ addsAllergens: ['gluten', 'milk'], addsConfirmed: true }, 'en')).toEqual({
      kind: 'adds',
      allergens: [
        { code: 'gluten', name: 'Cereals containing gluten' },
        { code: 'milk', name: 'Milk' },
      ],
    });
  });
});
