import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../ids.js';
import {
  bulkMenuItemsSchema,
  createMenuCategorySchema,
  createMenuItemSchema,
  deleteMenuCategoryQuerySchema,
  kitchenStationInputSchema,
  MAX_ORDERED_IDS,
  menuItemAvailabilitySchema,
  reorderMenuCategoriesSchema,
  reorderMenuItemsSchema,
  replaceMenuItemVariantsSchema,
  updateMenuCategorySchema,
  updateMenuItemSchema,
} from './menu.js';

describe('category requests (P2-T03)', () => {
  it('creates a category from a name alone', () => {
    expect(createMenuCategorySchema.parse({ name: { en: ' Mezze ', ar: 'مازة' } })).toEqual({
      name: { en: 'Mezze', ar: 'مازة' },
    });
  });

  it('takes a schedule, a station and visibility, or null to clear them', () => {
    const station = uuidv7();
    expect(
      createMenuCategorySchema.safeParse({
        name: { en: 'Breakfast' },
        isVisible: false,
        availabilitySchedule: [{ days: [0, 6], from: '08:00', to: '12:00' }],
        kitchenStationId: station,
      }).success,
    ).toBe(true);
    expect(
      updateMenuCategorySchema.parse({ availabilitySchedule: null, kitchenStationId: null }),
    ).toEqual({ availabilitySchedule: null, kitchenStationId: null });
  });

  it.each([
    ['an empty name', { name: {} }],
    ['an unknown language', { name: { de: 'Vorspeisen' } }],
    ['a long name', { name: { en: 'x'.repeat(81) } }],
    ['an empty schedule', { name: { en: 'x' }, availabilitySchedule: [] }],
    ['a position', { name: { en: 'x' }, position: 3 }],
  ])('refuses %s', (_label, body) => {
    expect(createMenuCategorySchema.safeParse(body).success).toBe(false);
  });

  it('refuses an update that changes nothing', () => {
    expect(updateMenuCategorySchema.safeParse({}).success).toBe(false);
  });

  it('orders every category once', () => {
    const [a, b] = [uuidv7(), uuidv7()];
    expect(reorderMenuCategoriesSchema.safeParse({ ids: [a, b] }).success).toBe(true);
    expect(reorderMenuCategoriesSchema.safeParse({ ids: [a, a] }).success).toBe(false);
    expect(reorderMenuCategoriesSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(
      reorderMenuCategoriesSchema.safeParse({
        ids: Array.from({ length: MAX_ORDERED_IDS + 1 }, () => uuidv7()),
      }).success,
    ).toBe(false);
  });

  it('moves dishes only to a category named by ID', () => {
    expect(deleteMenuCategoryQuerySchema.safeParse({}).success).toBe(true);
    expect(deleteMenuCategoryQuerySchema.safeParse({ moveItemsTo: 'mains' }).success).toBe(false);
  });

  it('names a kitchen station in at most 40 characters', () => {
    expect(kitchenStationInputSchema.safeParse({ name: { en: 'Grill' } }).success).toBe(true);
    expect(kitchenStationInputSchema.safeParse({ name: { en: 'x'.repeat(41) } }).success).toBe(
      false,
    );
  });
});

describe('dish requests (P2-T04)', () => {
  const category = uuidv7();

  it('creates a dish from a category and a name, the rest optional', () => {
    expect(createMenuItemSchema.parse({ categoryId: category, name: { en: ' Hummus ' } })).toEqual({
      categoryId: category,
      name: { en: 'Hummus' },
    });
  });

  it('takes every field, sizes included, and keeps tags in one order', () => {
    const parsed = createMenuItemSchema.parse({
      categoryId: category,
      name: { en: 'Shish taouk', ar: 'شيش طاووق' },
      description: { en: 'Chicken, garlic sauce' },
      basePriceMinor: 0,
      imageAssetId: null,
      isAvailable: false,
      isVisible: true,
      availabilitySchedule: [{ days: [5, 6], from: '12:00', to: '16:00' }],
      spiceLevel: 2,
      calories: 640,
      prepMinutes: 15,
      dietTags: ['halal'],
      itemTags: ['popular', 'new'],
      kitchenStationId: uuidv7(),
      variants: [
        { name: { en: 'Half' }, priceMinor: 700, isDefault: true },
        { name: { en: 'Full' }, priceMinor: 1200, isDefault: false },
      ],
    });
    expect(parsed.itemTags).toEqual(['new', 'popular']);
    expect(parsed.variants).toHaveLength(2);
  });

  it.each([
    ['no category', { name: { en: 'x' } }],
    ['a negative price', { categoryId: category, name: { en: 'x' }, basePriceMinor: -1 }],
    [
      'a price with cents as a fraction',
      { categoryId: category, name: { en: 'x' }, basePriceMinor: 6.5 },
    ],
    [
      'a price beyond the column',
      { categoryId: category, name: { en: 'x' }, basePriceMinor: 2 ** 31 },
    ],
    ['a spice level of 4', { categoryId: category, name: { en: 'x' }, spiceLevel: 4 }],
    ['a tag twice', { categoryId: category, name: { en: 'x' }, itemTags: ['new', 'new'] }],
    ['an unknown tag', { categoryId: category, name: { en: 'x' }, dietTags: ['keto'] }],
    [
      'a size with an id',
      {
        categoryId: category,
        name: { en: 'x' },
        variants: [{ id: uuidv7(), name: { en: 'S' }, priceMinor: 1, isDefault: true }],
      },
    ],
    ['a position', { categoryId: category, name: { en: 'x' }, position: 2 }],
    [
      '21 sizes',
      {
        categoryId: category,
        name: { en: 'x' },
        variants: Array.from({ length: 21 }, (_, n) => ({
          name: { en: `S${String(n)}` },
          priceMinor: 1,
          isDefault: n === 0,
        })),
      },
    ],
  ])('refuses %s', (_what, body) => {
    expect(createMenuItemSchema.safeParse(body).success).toBe(false);
  });

  it('updates any field, at least one, and takes null to clear', () => {
    expect(updateMenuItemSchema.parse({ description: null, imageAssetId: null })).toEqual({
      description: null,
      imageAssetId: null,
    });
    expect(updateMenuItemSchema.safeParse({}).success).toBe(false);
  });

  it('may replace the sizes in the same save, each kept size once', () => {
    const id = uuidv7();
    expect(updateMenuItemSchema.parse({ variants: [], basePriceMinor: 0 })).toEqual({
      variants: [],
      basePriceMinor: 0,
    });
    expect(
      updateMenuItemSchema.safeParse({
        variants: [
          { id, name: { en: 'S' }, priceMinor: 500, isDefault: true },
          { id, name: { en: 'L' }, priceMinor: 800, isDefault: false },
        ],
      }).success,
    ).toBe(false);
  });

  it('replaces sizes, keeping known ones by id, each only once', () => {
    const id = uuidv7();
    expect(
      replaceMenuItemVariantsSchema.safeParse({
        variants: [
          { id, name: { en: 'S' }, priceMinor: 500, isDefault: true },
          { name: { en: 'L' }, priceMinor: 800, isDefault: false },
        ],
      }).success,
    ).toBe(true);
    expect(replaceMenuItemVariantsSchema.safeParse({ variants: [] }).success).toBe(true);
    expect(
      replaceMenuItemVariantsSchema.safeParse({
        variants: [
          { id, name: { en: 'S' }, priceMinor: 500, isDefault: true },
          { id, name: { en: 'L' }, priceMinor: 800, isDefault: false },
        ],
      }).success,
    ).toBe(false);
  });

  it('orders dishes with each id once', () => {
    const id = uuidv7();
    expect(reorderMenuItemsSchema.safeParse({ ids: [id, uuidv7()] }).success).toBe(true);
    expect(reorderMenuItemsSchema.safeParse({ ids: [id, id] }).success).toBe(false);
    expect(reorderMenuItemsSchema.safeParse({ ids: [] }).success).toBe(false);
  });

  it('needs a category to move dishes, and none for the other bulk actions', () => {
    const ids = [uuidv7()];
    expect(
      bulkMenuItemsSchema.safeParse({ ids, action: 'move', categoryId: category }).success,
    ).toBe(true);
    expect(bulkMenuItemsSchema.safeParse({ ids, action: '86' }).success).toBe(true);
    expect(bulkMenuItemsSchema.safeParse({ ids, action: 'move' }).success).toBe(false);
    expect(
      bulkMenuItemsSchema.safeParse({ ids, action: 'hide', categoryId: category }).success,
    ).toBe(false);
    expect(bulkMenuItemsSchema.safeParse({ ids, action: 'delete' }).success).toBe(false);
    expect(bulkMenuItemsSchema.safeParse({ ids: [ids[0], ids[0]], action: 'show' }).success).toBe(
      false,
    );
  });

  it('switches availability with a boolean only', () => {
    expect(menuItemAvailabilitySchema.parse({ isAvailable: false })).toEqual({
      isAvailable: false,
    });
    expect(menuItemAvailabilitySchema.safeParse({ isAvailable: 'no' }).success).toBe(false);
  });
});
