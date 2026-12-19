import { describe, expect, it } from 'vitest';

import {
  ALLERGEN_CODES,
  type MenuSnapshotContent,
  type SessionItemView,
  type SessionState,
  uuidv7,
} from '@radd/shared';
import { ORDER_LINE_ERROR_CODES, validateOrderLine } from '@radd/shared/ordering/order-line';

import {
  choiceFromDraft,
  dishOrderMenu,
  DRAFT_PROBLEMS,
  draftDetails,
  draftProblem,
  draftUnavailable,
  myDrafts,
  noteLength,
  orderRequest,
  removableIngredients,
  stepQuantity,
  unorderableItemIds,
} from './dish-order';
import { NOTHING_UNAVAILABLE } from './menu-availability';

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

// Shaped like the seed (SEED_DATA), as in `dish-detail.test.ts`, with each dish's category.
const snapshot = {
  restaurant: {
    name: { en: 'Beit Radd' },
    defaultLocale: 'en',
    locales: ['en', 'ar'],
    timezone: 'Asia/Beirut',
    currency: { base: 'USD', showSecondary: true, rounding: { step: 5000, mode: 'nearest' } },
  },
  categories: [
    { id: CAT, name: { en: 'Mains' }, description: null, schedule: null, itemIds: [SALAD, GRILL] },
  ],
  items: {
    [SALAD]: {
      id: SALAD,
      categoryId: CAT,
      schedule: null,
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
      categoryId: CAT,
      schedule: null,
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

function draft(overrides: Partial<SessionItemView> = {}): SessionItemView {
  return {
    id: uuidv7(),
    participantId: ME,
    menuItemId: SALAD,
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 650,
    optionsPriceMinor: 0,
    lineTotalMinor: 650,
    name: { en: 'Fattoush', ar: 'فتّوش' },
    variantName: null,
    optionsSnapshot: [],
    removedIngredients: [],
    status: 'draft',
    roundId: null,
    shares: [],
    flags: [],
    priceChangedFromMinor: null,
    rejectionReason: null,
    voidedReason: null,
    ...overrides,
  };
}

const ME = '0199f2a4-5b6c-7d8e-9f01-0000000000a1';
const FRIEND = '0199f2a4-5b6c-7d8e-9f01-0000000000a2';
const FRIED_BREAD = '0199f2a4-5b6c-7d8e-9f01-000000000102';
const ONION = '0199f2a4-5b6c-7d8e-9f01-000000000104';
const LETTUCE = '0199f2a4-5b6c-7d8e-9f01-000000000101';

const context = (menu: NonNullable<ReturnType<typeof dishOrderMenu>>) => ({
  sessionStatus: 'open' as const,
  orderingMode: 'diner_direct' as const,
  actor: 'diner' as const,
  menu,
  unavailableItemIds: new Set<string>(),
  unavailableOptionIds: new Set<string>(),
  at: new Date('2026-12-18T18:00:00.000Z'),
});

describe('dishOrderMenu', () => {
  it('holds only the dish, its category and its groups, and checks a line like the API', () => {
    const menu = dishOrderMenu(snapshot, SALAD);
    expect(menu).not.toBeNull();
    if (!menu) return;
    expect(Object.keys(menu.items)).toEqual([SALAD]);
    expect(menu.categories).toEqual([{ id: CAT, schedule: null, itemIds: [SALAD] }]);
    expect(Object.keys(menu.modifierGroups)).toEqual([G1]);
    const line = validateOrderLine(
      context(menu),
      orderRequest(SALAD, {
        variantId: null,
        optionIds: [CHICKEN],
        quantity: 2,
        removedIngredientIds: [FRIED_BREAD],
        note: ' dressing on the side ',
      }),
    );
    expect(line).toMatchObject({
      ok: true,
      line: {
        unitPriceMinor: 650,
        optionsPriceMinor: 300,
        lineTotalMinor: 1900,
        note: 'dressing on the side',
      },
    });
  });

  it('refuses what the API refuses: an ingredient that cannot be left out', () => {
    const menu = dishOrderMenu(snapshot, SALAD);
    if (!menu) throw new Error('no menu');
    const line = validateOrderLine(
      context(menu),
      orderRequest(SALAD, {
        variantId: null,
        optionIds: [],
        quantity: 1,
        removedIngredientIds: [LETTUCE],
        note: '',
      }),
    );
    expect(line).toMatchObject({ ok: false, code: 'OPTION_RULES' });
  });

  it('skips a group the menu lacks, and is null for a dish not on the menu', () => {
    expect(Object.keys(dishOrderMenu(snapshot, GRILL)?.modifierGroups ?? {})).toEqual([G2]);
    expect(dishOrderMenu(snapshot, uuidv7())).toBeNull();
  });
});

describe('removableIngredients', () => {
  it('lists every ingredient the diner may leave out, in the reader’s language', () => {
    const menu = dishOrderMenu(snapshot, SALAD);
    if (!menu) throw new Error('no menu');
    expect(removableIngredients(menu, SALAD, 'ar', 'en')).toEqual([
      { id: FRIED_BREAD, name: 'خبز مقلي' },
      { id: ONION, name: 'بصل' },
    ]);
  });
});

describe('unorderableItemIds and draftUnavailable', () => {
  it('flags a draft once its dish or one of its options is switched off', () => {
    const off = unorderableItemIds(snapshot, {
      ...NOTHING_UNAVAILABLE,
      soldOutItemIds: new Set([SALAD]),
    });
    expect(off).toEqual([SALAD]);
    const none = { itemIds: new Set<string>(), optionIds: new Set<string>() };
    expect(draftUnavailable(draft(), none)).toBe(false);
    expect(draftUnavailable(draft(), { ...none, itemIds: new Set(off) })).toBe(true);
    expect(
      draftUnavailable(draft({ optionIds: [CHICKEN] }), { ...none, optionIds: new Set([CHICKEN]) }),
    ).toBe(true);
    expect(draftUnavailable(draft({ flags: ['unavailable'] }), none)).toBe(true);
  });
});

describe('myDrafts', () => {
  it('keeps one’s own lines that are not sent yet, in order', () => {
    const mine = draft();
    const sent = draft({ status: 'pending_approval' });
    const theirs = draft({ participantId: FRIEND });
    const later = draft();
    const state = { me: { participantId: ME }, items: [mine, sent, theirs, later] };
    expect(myDrafts(state as unknown as SessionState)).toEqual([mine, later]);
    expect(myDrafts(null)).toEqual([]);
  });
});

describe('draftDetails', () => {
  it('reads size, options, what is left out and the note', () => {
    const item = draft({
      variantName: { en: 'Large', ar: 'كبير' },
      optionsSnapshot: [
        {
          optionId: CHICKEN,
          groupId: G1,
          name: { en: 'Chicken', ar: 'دجاج' },
          priceDeltaMinor: 300,
        },
      ],
      removedIngredients: [{ ingredientId: ONION, name: { en: 'onion', ar: 'بصل' } }],
      note: 'No ice',
    });
    expect(draftDetails(item, 'ar', 'en', (name) => `بدون ${name}`)).toEqual([
      'كبير',
      'دجاج',
      'بدون بصل',
      'No ice',
    ]);
  });
});

describe('choices', () => {
  it('starts an edit from the draft', () => {
    const item = draft({ optionIds: [CHICKEN], quantity: 3, note: null });
    expect(choiceFromDraft(item)).toEqual({
      variantId: null,
      optionIds: [CHICKEN],
      quantity: 3,
      removedIngredientIds: [],
      note: '',
    });
  });

  it('keeps the quantity between 1 and 20, and counts a note as the rule does', () => {
    expect(stepQuantity(1, -1)).toBe(1);
    expect(stepQuantity(19, 1)).toBe(20);
    expect(stepQuantity(20, 1)).toBe(20);
    expect(noteLength('  🌶️ hot  ')).toBe(Array.from('🌶️ hot').length);
  });
});

describe('draftProblem', () => {
  it('has words for every code the order-line rule gives', () => {
    for (const code of ORDER_LINE_ERROR_CODES) expect(DRAFT_PROBLEMS).toContain(code);
  });

  it('names the route’s own answers', () => {
    expect(draftProblem(422, 'OPTION_RULES')).toBe('OPTION_RULES');
    expect(draftProblem(403, 'NOT_ITEM_OWNER')).toBe('ITEM_NOT_DRAFT');
    expect(draftProblem(404, null)).toBe('ITEM_NOT_DRAFT');
    expect(draftProblem(409, 'ITEM_NOT_DRAFT')).toBe('ITEM_NOT_DRAFT');
    expect(draftProblem(410, null)).toBe('NOT_AT_TABLE');
    expect(draftProblem(429, null)).toBe('RATE_LIMITED');
    expect(draftProblem(500, 'BOOM')).toBe('FAILED');
  });
});
