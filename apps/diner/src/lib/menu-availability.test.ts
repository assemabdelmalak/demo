import { describe, expect, it } from 'vitest';

import { type MenuSnapshotContent } from '@radd/shared';

import {
  dishState,
  menuAvailability,
  NOTHING_UNAVAILABLE,
  scheduleDays,
  scheduleLines,
  scheduledAvailability,
  weekdayName,
} from './menu-availability';

const ID = (n: number) => `0199f2a4-5b6c-7d8e-9f01-${String(n).padStart(12, '0')}`;

describe('menuAvailability and dishState', () => {
  const answer = {
    version: 2,
    unavailableItemIds: [ID(1)],
    unavailableOptionIds: [ID(20)],
    closedCategoryIds: [ID(10)],
    closedItemIds: [ID(1), ID(2)],
    lbpRate: 89_500,
    at: '2026-12-12T08:00:00.000Z',
  };

  const noOptions = { items: {}, modifierGroups: {} };

  it('marks switched-off dishes sold out, even inside their hours, and others closed', () => {
    const availability = menuAvailability(answer, noOptions);
    expect(dishState(ID(1), availability)).toBe('soldOut');
    expect(dishState(ID(2), availability)).toBe('closed');
    expect(dishState(ID(3), availability)).toBe('available');
    expect(availability.closedCategoryIds.has(ID(10))).toBe(true);
    expect([...availability.soldOutOptionIds]).toEqual([ID(20)]);
  });

  it('sells out a dish whose required choice has no option left, and no other', () => {
    // Only the fields the rule reads: the grill needs a side (exactly 1), Fattoush's protein is optional.
    const option = (n: number) => ({ id: ID(n), delta: 0, default: false });
    const snapshot = {
      items: {
        [ID(4)]: { id: ID(4), price: 1800, variants: [], modifierGroupIds: [ID(30)] },
        [ID(5)]: { id: ID(5), price: 650, variants: [], modifierGroupIds: [ID(31)] },
      },
      modifierGroups: {
        [ID(30)]: { id: ID(30), min: 1, max: 1, options: [option(21), option(22)] },
        [ID(31)]: { id: ID(31), min: 0, max: 1, options: [option(23)] },
      },
    } as unknown as Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>;
    const off = (ids: number[]) =>
      menuAvailability({ ...answer, unavailableOptionIds: ids.map(ID) }, snapshot);
    expect(dishState(ID(4), off([21]))).toBe('available');
    expect(dishState(ID(4), off([21, 22]))).toBe('soldOut');
    expect(dishState(ID(5), off([21, 22, 23]))).toBe('available');
    expect(off([21, 22]).soldOutOptionIds.has(ID(22))).toBe(true);
  });

  it('marks nothing when the answer could not be read', () => {
    expect(menuAvailability(null, noOptions)).toBe(NOTHING_UNAVAILABLE);
    expect(dishState(ID(1), NOTHING_UNAVAILABLE)).toBe('available');
  });
});

describe('scheduledAvailability (the preview)', () => {
  it("closes what the schedules close on the restaurant's clock, and sells out nothing", () => {
    const lunch = [{ days: [0, 1, 2, 3, 4, 5, 6], from: '12:00', to: '16:00' }];
    // Only the fields availability reads.
    const withSchedule = {
      restaurant: { timezone: 'Asia/Beirut' },
      categories: [
        { id: ID(10), schedule: lunch, itemIds: [ID(1)] },
        { id: ID(11), schedule: null, itemIds: [ID(2)] },
      ],
      items: { [ID(1)]: { schedule: null }, [ID(2)]: { schedule: null } },
      modifierGroups: {},
    } as unknown as MenuSnapshotContent;
    // 09:00 and 13:00 in Beirut (UTC+2 in December).
    const morning = scheduledAvailability(withSchedule, new Date('2026-12-12T07:00:00Z'));
    expect([...morning.closedCategoryIds]).toEqual([ID(10)]);
    expect(morning.soldOutItemIds.size).toBe(0);
    const noon = scheduledAvailability(withSchedule, new Date('2026-12-12T11:00:00Z'));
    expect(noon.closedCategoryIds.size).toBe(0);
  });
});

describe('scheduleLines and scheduleDays', () => {
  const words = { everyDay: 'every day', separator: ', ' };
  const text = (days: number[]) =>
    scheduleDays(scheduleLines([{ days, from: '12:00', to: '16:00' }])[0]!, 'en', words);

  it('writes every day, a run of three or more as a range, and the rest one by one', () => {
    expect(text([0, 1, 2, 3, 4, 5, 6])).toBe('every day');
    expect(text([1, 2, 3, 4, 5])).toBe('Mon–Fri');
    expect(text([1, 3])).toBe('Mon, Wed');
    expect(text([1, 2])).toBe('Mon, Tue');
    expect(text([1, 2, 3, 5])).toBe('Mon–Wed, Fri');
  });

  it('starts the week on Monday, so a weekend reads Sat, Sun and runs wrap past Sunday', () => {
    expect(text([0, 6])).toBe('Sat, Sun');
    expect(text([5, 6, 0])).toBe('Fri–Sun');
    expect(text([0, 1, 2, 6])).toBe('Mon, Tue, Sat, Sun');
  });

  it('keeps one line per window with its times', () => {
    const lines = scheduleLines([
      { days: [1], from: '08:00', to: '11:00' },
      { days: [5], from: '22:00', to: '02:00' },
    ]);
    expect(lines.map((line) => [line.from, line.to])).toEqual([
      ['08:00', '11:00'],
      ['22:00', '02:00'],
    ]);
  });

  it('names weekdays in Arabic with Western digits nowhere needed', () => {
    expect(weekdayName(1, 'ar-u-nu-latn')).toMatch(/الاثنين|الإثنين/);
    expect(weekdayName(0, 'en')).toBe('Sun');
  });
});
