import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../ids.js';
import {
  createMenuCategorySchema,
  deleteMenuCategoryQuerySchema,
  kitchenStationInputSchema,
  MAX_ORDERED_IDS,
  reorderMenuCategoriesSchema,
  updateMenuCategorySchema,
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
