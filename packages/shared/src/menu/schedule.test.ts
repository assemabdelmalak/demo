import { describe, expect, it } from 'vitest';

import { defaultLanguageNameIssues } from './rules.js';
import {
  availabilityScheduleSchema,
  availabilityWindowSchema,
  isWithinSchedule,
  localWeekTime,
  MAX_SCHEDULE_WINDOWS,
} from './schedule.js';

describe('availability schedule (P2-T03)', () => {
  it('takes windows on chosen days, sorting the days', () => {
    expect(availabilityWindowSchema.parse({ days: [6, 0, 3], from: '07:00', to: '11:30' })).toEqual(
      { days: [0, 3, 6], from: '07:00', to: '11:30' },
    );
  });

  it('allows a window that runs past midnight', () => {
    expect(
      availabilityWindowSchema.safeParse({ days: [5], from: '22:00', to: '02:00' }).success,
    ).toBe(true);
  });

  it.each([
    ['no day', { days: [], from: '07:00', to: '11:00' }],
    ['a day twice', { days: [1, 1], from: '07:00', to: '11:00' }],
    ['day 7', { days: [7], from: '07:00', to: '11:00' }],
    ['equal times', { days: [1], from: '07:00', to: '07:00' }],
    ['24:00', { days: [1], from: '07:00', to: '24:00' }],
    ['a 12-hour time', { days: [1], from: '7:00', to: '11:00' }],
    ['an extra field', { days: [1], from: '07:00', to: '11:00', note: 'x' }],
  ])('refuses %s', (_label, window) => {
    expect(availabilityWindowSchema.safeParse(window).success).toBe(false);
  });

  it('needs at least one window and at most a fortnight of them', () => {
    const window = { days: [1], from: '07:00', to: '11:00' };
    expect(availabilityScheduleSchema.safeParse([]).success).toBe(false);
    expect(availabilityScheduleSchema.safeParse([window]).success).toBe(true);
    expect(
      availabilityScheduleSchema.safeParse(Array(MAX_SCHEDULE_WINDOWS + 1).fill(window)).success,
    ).toBe(false);
  });
});

describe('menu rules (ADR-038)', () => {
  it("needs a name in the restaurant's default language", () => {
    expect(defaultLanguageNameIssues({ en: 'Mezze' }, 'en')).toEqual([]);
    expect(defaultLanguageNameIssues({ en: 'Mezze' }, 'ar')).toEqual([
      { path: ['name', 'ar'], message: "Required in the restaurant's default language" },
    ]);
    expect(defaultLanguageNameIssues({ ar: '  ' }, 'ar')).toHaveLength(1);
  });
});

describe('isWithinSchedule (P2-T09, ADR-042)', () => {
  // 2026-12-11 is a Friday (day 5). Beirut is UTC+2 in December, Dubai UTC+4 all year.
  const at = (iso: string) => new Date(iso);
  const lunch = [{ days: [1, 2, 3, 4, 5], from: '12:00', to: '15:30' }];

  it('treats no schedule as always offered', () => {
    expect(isWithinSchedule(null, at('2026-12-11T03:00:00Z'), 'Asia/Beirut')).toBe(true);
  });

  it('opens at `from` and closes at `to`, on the listed days only', () => {
    // 12:00 and 15:29 in Beirut are open; 11:59 and 15:30 are not.
    expect(isWithinSchedule(lunch, at('2026-12-11T10:00:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(lunch, at('2026-12-11T13:29:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(lunch, at('2026-12-11T09:59:00Z'), 'Asia/Beirut')).toBe(false);
    expect(isWithinSchedule(lunch, at('2026-12-11T13:30:00Z'), 'Asia/Beirut')).toBe(false);
    // Saturday at 13:00 in Beirut: not a listed day.
    expect(isWithinSchedule(lunch, at('2026-12-12T11:00:00Z'), 'Asia/Beirut')).toBe(false);
  });

  it("reads the restaurant's clock, not the server's", () => {
    // 11:00 UTC is 13:00 in Beirut (open) and 15:00 in Dubai (open), 16:00 UTC is 18:00 and 20:00.
    expect(isWithinSchedule(lunch, at('2026-12-11T11:00:00Z'), 'Asia/Dubai')).toBe(true);
    expect(isWithinSchedule(lunch, at('2026-12-11T12:00:00Z'), 'Asia/Dubai')).toBe(false);
    expect(isWithinSchedule(lunch, at('2026-12-11T12:00:00Z'), 'Asia/Beirut')).toBe(true);
    // Late Thursday in UTC is already Friday in Beirut.
    const fridayOnly = [{ days: [5], from: '00:00', to: '06:00' }];
    expect(isWithinSchedule(fridayOnly, at('2026-12-10T23:30:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(fridayOnly, at('2026-12-10T23:30:00Z'), 'UTC')).toBe(false);
  });

  it('runs a window past midnight into the next day', () => {
    const late = [{ days: [5], from: '22:00', to: '02:00' }];
    // Friday 23:00 and Saturday 01:59 in Beirut are open; Saturday 02:00 and 22:30 are not.
    expect(isWithinSchedule(late, at('2026-12-11T21:00:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(late, at('2026-12-11T23:59:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(late, at('2026-12-12T00:00:00Z'), 'Asia/Beirut')).toBe(false);
    expect(isWithinSchedule(late, at('2026-12-12T20:30:00Z'), 'Asia/Beirut')).toBe(false);
    // Friday 01:00 follows Thursday night, which is not listed.
    expect(isWithinSchedule(late, at('2026-12-10T23:00:00Z'), 'Asia/Beirut')).toBe(false);
  });

  it('runs Saturday night into Sunday morning', () => {
    const saturday = [{ days: [6], from: '20:00', to: '03:00' }];
    // Sunday 2026-12-13 at 02:00 in Beirut.
    expect(isWithinSchedule(saturday, at('2026-12-13T00:00:00Z'), 'Asia/Beirut')).toBe(true);
    expect(localWeekTime(at('2026-12-13T00:00:00Z'), 'Asia/Beirut')).toEqual({
      day: 0,
      minute: 120,
    });
  });

  it('is open during any of several windows', () => {
    const meals = [
      { days: [0, 6], from: '08:00', to: '11:00' },
      { days: [5], from: '18:00', to: '23:00' },
    ];
    expect(isWithinSchedule(meals, at('2026-12-11T17:00:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(meals, at('2026-12-12T07:00:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(meals, at('2026-12-11T07:00:00Z'), 'Asia/Beirut')).toBe(false);
  });

  it('follows daylight saving time where the timezone has it', () => {
    // Beirut is UTC+3 in July: 09:00 UTC is 12:00 local, a Wednesday (2026-07-15).
    expect(isWithinSchedule(lunch, at('2026-07-15T09:00:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isWithinSchedule(lunch, at('2026-07-15T08:59:00Z'), 'Asia/Beirut')).toBe(false);
  });
});
