import { describe, expect, it } from 'vitest';

import {
  type AvailabilitySnapshot,
  buildAvailabilitySource,
  publicAvailabilitySchema,
  resolveAvailability,
} from './availability.js';

const uuid = (n: number) => `0199f2a4-5b6c-7d8e-9f01-${String(n).padStart(12, '0')}`;
const BREAKFAST = uuid(1);
const GRILLS = uuid(2);
const [FOUL, MANAKISH, KAFTA, TAWOOK, SHAWARMA] = [10, 11, 20, 21, 22].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
];
const [HALLOUMI, GARLIC] = [30, 31].map(uuid) as [string, string];

const snapshot: AvailabilitySnapshot = {
  version: 4,
  restaurant: { timezone: 'Asia/Beirut' },
  categories: [
    {
      id: BREAKFAST,
      schedule: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '07:00', to: '11:30' }],
      itemIds: [FOUL, MANAKISH],
    },
    { id: GRILLS, schedule: null, itemIds: [KAFTA, TAWOOK] },
  ],
  items: {
    [FOUL]: { schedule: null },
    [MANAKISH]: { schedule: null },
    [KAFTA]: { schedule: null },
    // Weekend evenings only, though its category is always open.
    [TAWOOK]: { schedule: [{ days: [5, 6], from: '18:00', to: '23:00' }] },
  },
  modifierGroups: {
    [uuid(40)]: { options: [{ id: HALLOUMI }, { id: GARLIC }] },
    // Two groups may not share an option, but a repeated ID must not be listed twice.
    [uuid(41)]: { options: [{ id: GARLIC }] },
  },
};

describe('live availability (P2-T09, ADR-042)', () => {
  it('lists only switched-off rows the published version shows, in menu order', () => {
    const source = buildAvailabilitySource(snapshot, {
      lbpRate: 89_500,
      // Shawarma was added after this version: diners must not learn its ID.
      unavailableItemIds: [TAWOOK, SHAWARMA, FOUL],
      unavailableOptionIds: [GARLIC, uuid(99)],
    });
    expect(source).toEqual({
      version: 4,
      timezone: 'Asia/Beirut',
      lbpRate: 89_500,
      unavailableItemIds: [FOUL, TAWOOK],
      unavailableOptionIds: [GARLIC],
      categorySchedules: [{ id: BREAKFAST, schedule: snapshot.categories[0]?.schedule }],
      itemSchedules: [{ id: TAWOOK, schedule: snapshot.items[TAWOOK]?.schedule }],
    });
  });

  it('closes categories and dishes outside their schedule on the restaurant clock', () => {
    const source = buildAvailabilitySource(snapshot, {
      lbpRate: 89_500,
      unavailableItemIds: [],
      unavailableOptionIds: [],
    });
    // Friday 2026-12-11, 09:00 in Beirut: breakfast open, tawook not yet.
    const morning = resolveAvailability(source, new Date('2026-12-11T07:00:00Z'));
    expect(morning).toMatchObject({ closedCategoryIds: [], closedItemIds: [TAWOOK] });
    // 19:00 in Beirut: breakfast closed, tawook on.
    const evening = resolveAvailability(source, new Date('2026-12-11T17:00:00Z'));
    expect(evening).toEqual({
      version: 4,
      unavailableItemIds: [],
      unavailableOptionIds: [],
      closedCategoryIds: [BREAKFAST],
      closedItemIds: [],
      lbpRate: 89_500,
      at: '2026-12-11T17:00:00.000Z',
    });
    expect(publicAvailabilitySchema.parse(evening)).toEqual(evening);
  });
});
