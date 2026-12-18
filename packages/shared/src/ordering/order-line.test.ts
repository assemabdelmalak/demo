import { describe, expect, it } from 'vitest';

import { ORDERING_MODES, SESSION_STATUSES } from '../enums.js';
import { ERROR_CATALOGUE } from '../errors.js';
import {
  type OrderLineContext,
  type OrderLineMenu,
  type OrderLineRequest,
  normalizeLineNote,
  ORDER_LINE_ERROR_CODES,
  validateOrderLine,
} from './order-line.js';

const uuid = (n: number) => `0199f2a4-5b6c-7d8e-9f01-${String(n).padStart(12, '0')}`;
const [MEZZE, BREAKFAST] = [1, 2].map(uuid) as [string, string];
const [FATTOUSH, GRILL, MANAKISH, WEEKEND, HIDDEN] = [10, 11, 12, 13, 14].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
];
const [SMALL, LARGE] = [20, 21].map(uuid) as [string, string];
const [DRESSING, EXTRAS] = [30, 31].map(uuid) as [string, string];
const [LEMON, POMEGRANATE, HALLOUMI, TOUM] = [40, 41, 42, 43].map(uuid) as [
  string,
  string,
  string,
  string,
];
const [ONION, BREAD, TOMATO] = [50, 51, 52].map(uuid) as [string, string, string];

const menu: OrderLineMenu = {
  restaurant: { timezone: 'Asia/Beirut' },
  categories: [
    { id: MEZZE, schedule: null, itemIds: [FATTOUSH, GRILL, WEEKEND] },
    {
      id: BREAKFAST,
      schedule: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '07:00', to: '11:30' }],
      itemIds: [MANAKISH],
    },
  ],
  items: {
    [FATTOUSH]: {
      id: FATTOUSH,
      categoryId: MEZZE,
      name: { en: 'Fattoush', ar: 'فتوش' },
      price: 650,
      variants: [],
      ingredients: [
        { id: ONION, name: { en: 'Onion', ar: 'بصل' }, removable: true },
        { id: BREAD, name: { en: 'Fried bread', ar: 'خبز مقلي' }, removable: false },
      ],
      modifierGroupIds: [DRESSING, EXTRAS],
      schedule: null,
    },
    [GRILL]: {
      id: GRILL,
      categoryId: MEZZE,
      name: { en: 'Mixed grill' },
      price: 1500,
      variants: [
        { id: SMALL, name: { en: 'Small' }, price: 1200, default: true },
        { id: LARGE, name: { en: 'Large' }, price: 1900, default: false },
      ],
      ingredients: [{ id: TOMATO, name: { en: 'Tomato' }, removable: true }],
      modifierGroupIds: [EXTRAS],
      schedule: null,
    },
    [MANAKISH]: {
      id: MANAKISH,
      categoryId: BREAKFAST,
      name: { en: "Man'oushe" },
      price: 300,
      variants: [],
      ingredients: [],
      modifierGroupIds: [],
      schedule: null,
    },
    [WEEKEND]: {
      id: WEEKEND,
      categoryId: MEZZE,
      name: { en: 'Weekend special' },
      price: 2000,
      variants: [],
      ingredients: [],
      modifierGroupIds: [],
      // Friday and Saturday evenings.
      schedule: [{ days: [5, 6], from: '18:00', to: '23:00' }],
    },
    // Listed under no category: hidden, as the snapshot builder never writes it.
    [HIDDEN]: {
      id: HIDDEN,
      categoryId: MEZZE,
      name: { en: 'Hidden' },
      price: 100,
      variants: [],
      ingredients: [],
      modifierGroupIds: [],
      schedule: null,
    },
  },
  modifierGroups: {
    [DRESSING]: {
      id: DRESSING,
      min: 1,
      max: 1,
      options: [
        { id: LEMON, name: { en: 'Lemon', ar: 'حامض' }, delta: 0, default: true },
        { id: POMEGRANATE, name: { en: 'Pomegranate' }, delta: 50, default: false },
      ],
    },
    [EXTRAS]: {
      id: EXTRAS,
      min: 0,
      max: 2,
      options: [
        { id: HALLOUMI, name: { en: 'Halloumi' }, delta: 300, default: false },
        { id: TOUM, name: { en: 'Toum' }, delta: 100, default: false },
      ],
    },
  },
};

// Thursday 2026-12-17, 13:00 in Beirut: breakfast closed, the weekend special not on.
const THURSDAY_LUNCH = new Date('2026-12-17T11:00:00Z');

function context(overrides: Partial<OrderLineContext> = {}): OrderLineContext {
  return {
    sessionStatus: 'open',
    orderingMode: 'diner_with_approval',
    actor: 'diner',
    menu,
    unavailableItemIds: new Set(),
    unavailableOptionIds: new Set(),
    at: THURSDAY_LUNCH,
    ...overrides,
  };
}

function fattoush(overrides: Partial<OrderLineRequest> = {}): OrderLineRequest {
  return {
    menuItemId: FATTOUSH,
    variantId: null,
    quantity: 1,
    optionIds: [LEMON],
    removedIngredientIds: [],
    note: null,
    ...overrides,
  };
}

describe('validateOrderLine (P4-T05.a, ADR-062)', () => {
  it('prices a line from the menu and keeps every name as it is now', () => {
    const result = validateOrderLine(
      context(),
      fattoush({
        quantity: 2,
        // Asked out of menu order: kept in menu order.
        optionIds: [TOUM, POMEGRANATE, HALLOUMI],
        removedIngredientIds: [ONION],
        note: '  no ice please ',
      }),
    );
    expect(result).toEqual({
      ok: true,
      line: {
        menuItemId: FATTOUSH,
        variantId: null,
        quantity: 2,
        optionIds: [POMEGRANATE, HALLOUMI, TOUM],
        removedIngredientIds: [ONION],
        note: 'no ice please',
        unitPriceMinor: 650,
        optionsPriceMinor: 450,
        lineTotalMinor: 2200,
        name: { en: 'Fattoush', ar: 'فتوش' },
        variantName: null,
        options: [
          {
            optionId: POMEGRANATE,
            groupId: DRESSING,
            name: { en: 'Pomegranate' },
            priceDeltaMinor: 50,
          },
          { optionId: HALLOUMI, groupId: EXTRAS, name: { en: 'Halloumi' }, priceDeltaMinor: 300 },
          { optionId: TOUM, groupId: EXTRAS, name: { en: 'Toum' }, priceDeltaMinor: 100 },
        ],
        removedIngredients: [{ ingredientId: ONION, name: { en: 'Onion', ar: 'بصل' } }],
        categoryId: MEZZE,
      },
    });
  });

  it("takes a size's price and name in place of the dish's", () => {
    const result = validateOrderLine(context(), {
      ...fattoush(),
      menuItemId: GRILL,
      variantId: LARGE,
      optionIds: [],
      quantity: 3,
    });
    expect(result).toMatchObject({
      ok: true,
      line: { unitPriceMinor: 1900, optionsPriceMinor: 0, lineTotalMinor: 5700 },
    });
    expect(result.ok && result.line.variantName).toEqual({ en: 'Large' });
  });

  describe('SESSION_NOT_OPEN', () => {
    it.each(SESSION_STATUSES.filter((status) => status !== 'open'))(
      'refuses a table that is %s, before anything else',
      (sessionStatus) => {
        const result = validateOrderLine(
          context({ sessionStatus, orderingMode: 'browse_only' }),
          fattoush({ quantity: 0 }),
        );
        expect(result).toEqual({ ok: false, code: 'SESSION_NOT_OPEN', issues: [] });
      },
    );
  });

  describe('ORDERING_DISABLED', () => {
    it.each(ORDERING_MODES.map((mode) => [mode] as const))('mode %s', (orderingMode) => {
      const diner = validateOrderLine(context({ orderingMode }), fattoush());
      const staff = validateOrderLine(context({ orderingMode, actor: 'staff' }), fattoush());
      const dinerAdds = orderingMode === 'diner_with_approval' || orderingMode === 'diner_direct';
      expect(diner.ok ? 'ok' : diner.code).toBe(dinerAdds ? 'ok' : 'ORDERING_DISABLED');
      // Staff add for anyone unless the restaurant is a menu only.
      expect(staff.ok ? 'ok' : staff.code).toBe(
        orderingMode === 'browse_only' ? 'ORDERING_DISABLED' : 'ok',
      );
    });
  });

  describe('QTY_RANGE', () => {
    it.each([0, -1, 21, 1.5, Number.NaN])('refuses %s portions', (quantity) => {
      expect(validateOrderLine(context(), fattoush({ quantity }))).toMatchObject({
        ok: false,
        code: 'QTY_RANGE',
      });
    });

    it.each([1, 20])('takes %s portions', (quantity) => {
      expect(validateOrderLine(context(), fattoush({ quantity })).ok).toBe(true);
    });
  });

  describe('NOTE_TOO_LONG', () => {
    it('counts characters, not UTF-16 units, after trimming', () => {
      const emoji = '🌶'.repeat(140);
      expect(validateOrderLine(context(), fattoush({ note: ` ${emoji} ` })).ok).toBe(true);
      expect(validateOrderLine(context(), fattoush({ note: `${emoji}x` }))).toMatchObject({
        ok: false,
        code: 'NOTE_TOO_LONG',
      });
    });

    it('keeps no note when only spaces are sent', () => {
      const result = validateOrderLine(context(), fattoush({ note: '   ' }));
      expect(result.ok && result.line.note).toBeNull();
      expect(normalizeLineNote(undefined)).toBeNull();
    });
  });

  describe('ITEM_UNAVAILABLE', () => {
    it.each([
      ['a dish the menu does not have', uuid(99)],
      ['a dish listed under no category', HIDDEN],
    ])('refuses %s', (_name, menuItemId) => {
      expect(validateOrderLine(context(), fattoush({ menuItemId }))).toMatchObject({
        ok: false,
        code: 'ITEM_UNAVAILABLE',
      });
    });

    it('refuses a dish the kitchen switched off', () => {
      const result = validateOrderLine(
        context({ unavailableItemIds: new Set([FATTOUSH]) }),
        fattoush(),
      );
      expect(result).toMatchObject({ ok: false, code: 'ITEM_UNAVAILABLE' });
    });

    it('refuses a dish whose required choice ran out (ADR-052)', () => {
      const result = validateOrderLine(
        context({ unavailableOptionIds: new Set([LEMON, POMEGRANATE]) }),
        fattoush(),
      );
      expect(result).toMatchObject({ ok: false, code: 'ITEM_UNAVAILABLE' });
    });
  });

  describe('SCHEDULE_CLOSED', () => {
    it("closes a dish outside its category's hours, on the restaurant's clock", () => {
      const request = { ...fattoush(), menuItemId: MANAKISH, optionIds: [] };
      expect(validateOrderLine(context(), request)).toMatchObject({
        ok: false,
        code: 'SCHEDULE_CLOSED',
      });
      // 09:00 in Beirut is 07:00 UTC: breakfast is on.
      const morning = context({ at: new Date('2026-12-17T07:00:00Z') });
      expect(validateOrderLine(morning, request).ok).toBe(true);
    });

    it('closes a dish outside its own hours', () => {
      const request = { ...fattoush(), menuItemId: WEEKEND, optionIds: [] };
      expect(validateOrderLine(context(), request)).toMatchObject({ code: 'SCHEDULE_CLOSED' });
      const fridayNight = context({ at: new Date('2026-12-18T18:30:00Z') });
      expect(validateOrderLine(fridayNight, request).ok).toBe(true);
    });
  });

  describe('OPTION_RULES', () => {
    it('lists every issue with the options and the ingredients', () => {
      const result = validateOrderLine(
        context({ unavailableOptionIds: new Set([TOUM]) }),
        fattoush({
          optionIds: [LEMON, POMEGRANATE, TOUM, uuid(98)],
          removedIngredientIds: [ONION, ONION, BREAD, uuid(97)],
        }),
      );
      expect(result).toEqual({
        ok: false,
        code: 'OPTION_RULES',
        issues: [
          { code: 'unknown_option', optionId: uuid(98) },
          { code: 'too_many', groupId: DRESSING, max: 1 },
          { code: 'option_unavailable', groupId: EXTRAS, optionId: TOUM },
          { code: 'duplicate_ingredient', ingredientId: ONION },
          { code: 'ingredient_not_removable', ingredientId: BREAD },
          { code: 'unknown_ingredient', ingredientId: uuid(97) },
        ],
      });
    });

    it.each([
      [
        'no size on a dish that has sizes',
        { menuItemId: GRILL, variantId: null },
        'variant_required',
      ],
      ['a size on a dish that has none', { variantId: SMALL }, 'unknown_variant'],
      ['a missing required choice', { optionIds: [] }, 'too_few'],
      ['an option twice', { optionIds: [LEMON, LEMON] }, 'duplicate_option'],
      ["another dish's ingredient", { removedIngredientIds: [TOMATO] }, 'unknown_ingredient'],
    ] as const)('refuses %s', (_name, change, issue) => {
      const result = validateOrderLine(context(), fattoush({ ...change }));
      expect(result.ok).toBe(false);
      expect(!result.ok && result.code).toBe('OPTION_RULES');
      expect(!result.ok && result.issues.map((entry) => entry.code)).toContain(issue);
    });
  });

  it('answers only the codes it documents', () => {
    expect(ORDER_LINE_ERROR_CODES).toEqual([
      'SESSION_NOT_OPEN',
      'ORDERING_DISABLED',
      'QTY_RANGE',
      'NOTE_TOO_LONG',
      'ITEM_UNAVAILABLE',
      'SCHEDULE_CLOSED',
      'OPTION_RULES',
    ]);
    for (const code of ORDER_LINE_ERROR_CODES)
      expect(ERROR_CATALOGUE[code].status).toBeGreaterThan(400);
  });
});
