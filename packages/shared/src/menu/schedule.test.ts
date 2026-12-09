import { describe, expect, it } from 'vitest';

import { defaultLanguageNameIssues } from './rules.js';
import {
  availabilityScheduleSchema,
  availabilityWindowSchema,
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
