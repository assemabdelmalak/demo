import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES, type AllergenStatus, type MenuSnapshotContent } from '@radd/shared';

import { formatPreviewDate, isPreviewToken, pickText, previewMenu } from './preview';

const CAT = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const EMPTY_CAT = '0199f2a4-5b6c-7d8e-9f01-000000000002';
const SALAD = '0199f2a4-5b6c-7d8e-9f01-000000000011';
const GRILL = '0199f2a4-5b6c-7d8e-9f01-000000000012';

function statuses(set: Partial<Record<(typeof ALLERGEN_CODES)[number], AllergenStatus>> = {}) {
  return Object.fromEntries(ALLERGEN_CODES.map((code) => [code, set[code] ?? 'unknown']));
}

// Only the fields the preview reads; the rest of a snapshot is irrelevant here.
const snapshot = {
  restaurant: {
    name: { en: 'Beit Radd', ar: 'بيت رد' },
    defaultLocale: 'en',
    timezone: 'Asia/Beirut',
    currency: { base: 'USD', showSecondary: true, rounding: { step: 5000, mode: 'nearest' } },
  },
  categories: [
    {
      id: CAT,
      name: { en: 'Mezze', ar: 'مازة' },
      description: null,
      schedule: [{ days: [1, 2, 3, 4, 5], from: '12:00', to: '16:00' }],
      itemIds: [SALAD, GRILL],
    },
    {
      id: EMPTY_CAT,
      name: { en: 'Gone' },
      description: null,
      schedule: null,
      itemIds: ['missing'],
    },
  ],
  items: {
    [SALAD]: {
      id: SALAD,
      name: { en: 'Fattoush', ar: 'فتوش' },
      description: { en: 'Crisp vegetables' },
      price: 650,
      variants: [],
      image: { width: 1200, height: 900, thumbhash: null, variants: [] },
      diets: ['vegetarian', 'vegan'],
      tags: ['chef_pick', 'new'],
      spice: 2,
      allergens: {
        confirmedAt: '2026-12-01T10:00:00.000Z',
        statuses: statuses({ sesame: 'free', gluten: 'contains', milk: 'may_contain' }),
        notes: { gluten: { en: 'Toasted bread' } },
      },
    },
    [GRILL]: {
      id: GRILL,
      name: { en: 'Shish taouk' },
      description: null,
      price: 0,
      variants: [
        { id: 'v1', name: { en: 'Small', ar: 'صغير' }, price: 900, default: true },
        { id: 'v2', name: { en: 'Large', ar: 'كبير' }, price: 1400, default: false },
      ],
      image: null,
      diets: ['halal'],
      tags: [],
      spice: null,
      allergens: { confirmedAt: null, statuses: statuses(), notes: {} },
    },
  },
} as unknown as MenuSnapshotContent;

describe('previewMenu', () => {
  it('lists categories and dishes in menu order, in the reader language with a fallback', () => {
    const menu = previewMenu(snapshot, 'ar', null);
    expect(menu.restaurantName).toBe('بيت رد');
    expect(menu.sections.map((section) => section.name)).toEqual(['مازة']);
    expect(menu.sections[0]?.dishes.map((dish) => dish.name)).toEqual(['فتوش', 'Shish taouk']);
    expect(menu.sections[0]?.dishes[0]?.description).toBe('Crisp vegetables');
  });

  it('gives each dish its photo and tag icons, and each category its serving hours', () => {
    const [section] = previewMenu(snapshot, 'en', null).sections;
    const [salad, grill] = section?.dishes ?? [];
    expect(section?.schedule).toEqual([{ days: [1, 2, 3, 4, 5], from: '12:00', to: '16:00' }]);
    expect(salad?.tags).toEqual({ vegan: true, spice: 2, chefPick: true });
    expect(salad?.image?.width).toBe(1200);
    // No spice level is no chilli; halal and "new" have no icon of their own.
    expect(grill?.tags).toEqual({ vegan: false, spice: 0, chefPick: false });
    expect(grill?.image).toBeNull();
  });

  it('leaves out a category with no dish to show', () => {
    expect(previewMenu(snapshot, 'en', null).sections).toHaveLength(1);
  });

  it('shows one price, or one per size with its name', () => {
    const [salad, grill] = previewMenu(snapshot, 'en', null).sections[0]?.dishes ?? [];
    expect(salad?.prices).toEqual([{ label: null, primary: '$6.50', secondary: null }]);
    expect(grill?.prices).toEqual([
      { label: 'Small', primary: '$9.00', secondary: null },
      { label: 'Large', primary: '$14.00', secondary: null },
    ]);
  });

  it('adds the pounds under each price at the live rate, rounded to the step (ADR-051)', () => {
    const [salad, grill] = previewMenu(snapshot, 'ar', 89_500).sections[0]?.dishes ?? [];
    expect(salad?.prices).toEqual([{ label: null, primary: '$6.50', secondary: '580,000 ل.ل.' }]);
    expect(grill?.prices.map((price) => price.secondary)).toEqual([
      '805,000 ل.ل.',
      '1,255,000 ل.ل.',
    ]);
    expect(previewMenu(snapshot, 'en', 89_500).rateDisclosure).toEqual({
      base: 'USD',
      rate: '89,500',
    });
  });

  it('shows the base price alone, with no rate line, when hidden or the rate is unknown', () => {
    expect(previewMenu(snapshot, 'en', null).rateDisclosure).toBeNull();
    const hidden = {
      ...snapshot,
      restaurant: {
        ...snapshot.restaurant,
        currency: { ...snapshot.restaurant.currency, showSecondary: false },
      },
    } as MenuSnapshotContent;
    const menu = previewMenu(hidden, 'en', 89_500);
    expect(menu.rateDisclosure).toBeNull();
    expect(menu.sections[0]?.dishes[0]?.prices[0]?.secondary).toBeNull();
  });

  it('groups confirmed allergens as ALLERGEN_SAFETY §4 orders them', () => {
    const salad = previewMenu(snapshot, 'en', null).sections[0]?.dishes[0];
    if (salad?.allergens.kind !== 'confirmed') throw new Error('expected confirmed allergens');
    expect(salad.allergens.groups.map((group) => group.status)).toEqual([
      'contains',
      'may_contain',
      'free',
      'unknown',
    ]);
    expect(salad.allergens.groups[0]?.allergens).toEqual(['gluten']);
    expect(salad.allergens.groups[3]?.allergens).toHaveLength(11);
    expect(salad.allergens.notes).toEqual([{ allergen: 'gluten', text: 'Toasted bread' }]);
  });

  it('treats a dish with no confirmation as never confirmed, whatever its statuses say', () => {
    const grill = previewMenu(snapshot, 'en', null).sections[0]?.dishes[1];
    expect(grill?.allergens).toEqual({ kind: 'never' });
  });
});

describe('pickText', () => {
  it('falls back to the menu language, then to any language', () => {
    expect(pickText({ en: 'Tea', ar: 'شاي' }, 'ar', 'en')).toBe('شاي');
    expect(pickText({ en: 'Tea' }, 'ar', 'en')).toBe('Tea');
    expect(pickText({ fr: 'Thé' }, 'ar', 'en')).toBe('Thé');
    expect(pickText(null, 'en', 'en')).toBe('');
  });
});

describe('isPreviewToken', () => {
  it('accepts only the 43-character tokens the API makes', () => {
    expect(isPreviewToken('a'.repeat(43))).toBe(true);
    expect(isPreviewToken('a'.repeat(42))).toBe(false);
    expect(isPreviewToken(`${'a'.repeat(42)}/`)).toBe(false);
  });
});

describe('formatPreviewDate', () => {
  it('uses the restaurant time zone and Western digits in Arabic', () => {
    const time = formatPreviewDate('2026-12-10T12:05:00.000Z', 'ar', 'Asia/Beirut', 'time');
    expect(time).toMatch(/2:05/);
    expect(time).not.toMatch(/[٠-٩]/);
  });
});
