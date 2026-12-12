import { describe, expect, it } from 'vitest';

import { type MenuSnapshotContent } from '@radd/shared';
import { buildSearchIndex, searchMenu } from '@radd/shared/search';

import { type MenuAvailability } from './menu-availability';
import { menuSearchDishes } from './menu-search';
import { type PreviewMenu } from './preview';

const SALADS = 'cat-salads';
const BREAKFAST = 'cat-breakfast';

// The parts of a published menu that search and the filters read: names and descriptions in
// each language, prices, diets, spice, option groups and allergens.
const confirmedFree = {
  confirmedAt: '2026-11-01T09:00:00.000Z',
  statuses: { gluten: 'contains', tree_nuts: 'free' },
};
const facts = { price: 650, variants: [], spice: null, diets: ['vegan'], modifierGroupIds: [] };
const snapshot = {
  restaurant: { slug: 'beit-tayta' },
  modifierGroups: {
    g1: {
      min: 0,
      options: [{ addsAllergens: ['milk'], addsConfirmed: true }],
    },
  },
  categories: [
    { id: SALADS, name: { en: 'Salads', ar: 'سلطات' } },
    { id: BREAKFAST, name: { en: 'Breakfast', ar: 'ترويقة' } },
  ],
  items: {
    fattoush: {
      id: 'fattoush',
      name: { en: 'Fattoush', ar: 'فتّوش' },
      description: { en: 'Bread salad', ar: 'سلطة بالخبز' },
      ...facts,
      modifierGroupIds: ['g1'],
      allergens: confirmedFree,
    },
    tabbouleh: {
      id: 'tabbouleh',
      name: { en: 'Tabbouleh', ar: 'تبّولة' },
      description: null,
      ...facts,
      allergens: confirmedFree,
    },
    foul: {
      id: 'foul',
      name: { en: 'Foul', ar: 'فول' },
      description: null,
      ...facts,
      price: 0,
      variants: [{ price: 500 }, { price: 400 }],
      spice: 2,
      diets: [],
      allergens: { confirmedAt: null, statuses: {} },
    },
  },
} as unknown as MenuSnapshotContent;

const dish = (id: string, name: string, description: string | null = null) => ({
  id,
  name,
  description,
  image: null,
  tags: { vegan: true, spice: 0, chefPick: false },
  prices: [{ label: null, primary: '$6.50', secondary: null }],
  allergens: { kind: 'never' as const },
});

// The page's menu in English: the shown name and description of each dish.
const menu: PreviewMenu = {
  restaurantName: 'Beit Tayta',
  timezone: 'Asia/Beirut',
  rateDisclosure: null,
  sections: [
    {
      id: SALADS,
      name: 'Salads',
      description: null,
      schedule: null,
      dishes: [dish('fattoush', 'Fattoush', 'Bread salad'), dish('tabbouleh', 'Tabbouleh')],
    },
    {
      id: BREAKFAST,
      name: 'Breakfast',
      description: null,
      schedule: null,
      dishes: [dish('foul', 'Foul')],
    },
  ],
};

const availability = (overrides: Partial<MenuAvailability> = {}): MenuAvailability => ({
  soldOutItemIds: new Set(),
  soldOutOptionIds: new Set(),
  closedItemIds: new Set(),
  closedCategoryIds: new Set(),
  ...overrides,
});

const build = (overrides: { preview?: boolean; availability?: MenuAvailability } = {}) =>
  menuSearchDishes({
    snapshot,
    menu,
    locale: 'en',
    availability: overrides.availability ?? availability(),
    cdnUrl: 'https://cdn.example',
    preview: overrides.preview ?? false,
  });

describe('menuSearchDishes (ADR-054, P3-T05.a)', () => {
  it('lists every dish of every category, in menu order', () => {
    expect(build().map((entry) => entry.id)).toEqual(['fattoush', 'tabbouleh', 'foul']);
  });

  it('keeps the shown texts as name and description, and the other languages beside them', () => {
    const [fattoush] = build();
    expect(fattoush?.fields).toEqual([
      { key: 'name', kind: 'name', text: 'Fattoush' },
      { key: 'description', kind: 'description', text: 'Bread salad' },
      { key: 'category:en', kind: 'category', text: 'Salads' },
      { key: 'name:ar', kind: 'name', text: 'فتّوش' },
      { key: 'description:ar', kind: 'description', text: 'سلطة بالخبز' },
      { key: 'category:ar', kind: 'category', text: 'سلطات' },
    ]);
  });

  it('links each dish to its page, except in the preview', () => {
    expect(build()[0]?.href).toBe('/r/beit-tayta/d/fattoush');
    expect(build({ preview: true })[0]?.href).toBeNull();
  });

  it('carries what cannot be ordered now: sold out, or a category outside its hours', () => {
    const dishes = build({
      availability: availability({
        soldOutItemIds: new Set(['tabbouleh']),
        closedCategoryIds: new Set([BREAKFAST]),
      }),
    });
    expect(dishes.map((entry) => entry.state)).toEqual(['available', 'soldOut', 'closed']);
  });

  it('feeds the search: Arabic and "salata" both find Fattoush, with the words to highlight', () => {
    const index = buildSearchIndex(build());
    const [arabic] = searchMenu(index, 'فتوش');
    expect(arabic?.id).toBe('fattoush');
    expect(arabic?.ranges['name:ar']).toEqual([[0, 5]]);
    // The synonym table knows فتوش is Fattoush, so the English name is highlighted too.
    expect(arabic?.ranges.name).toEqual([[0, 8]]);
    expect(searchMenu(index, 'salata').map((match) => match.id)).toEqual(['fattoush', 'tabbouleh']);
    expect(searchMenu(index, 'fatoush')[0]?.ranges.name).toEqual([[0, 8]]);
  });

  it('carries what the filters read from the published dish (P3-T05.b)', () => {
    const [fattoush, , foul] = build();
    expect(fattoush?.filter).toEqual({
      diets: ['vegan'],
      spice: 0,
      fromPrice: 650,
      allergens: { confirmed: true, statuses: { gluten: 'contains', tree_nuts: 'free' } },
      groups: [{ min: 0, options: [{ addsAllergens: ['milk'], addsConfirmed: true }] }],
    });
    expect(foul?.filter.fromPrice).toBe(400);
    expect(foul?.filter.spice).toBe(2);
    expect(foul?.filter.allergens.confirmed).toBe(false);
  });
});
