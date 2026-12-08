import { describe, expect, it } from 'vitest';

import {
  MAX_OPENING_HOURS,
  openingHoursSchema,
  type OpeningHoursSlot,
  openingHoursSlotSchema,
  overlappingOpeningHours,
} from './opening-hours.js';

const slot = (day: number, open: string, close: string): OpeningHoursSlot => ({ day, open, close });

describe('openingHoursSlotSchema', () => {
  it('accepts 24-hour times, including a close after midnight', () => {
    for (const value of [
      slot(0, '12:00', '23:30'),
      slot(5, '18:00', '02:00'),
      slot(6, '00:00', '23:59'),
    ]) {
      expect(openingHoursSlotSchema.parse(value)).toEqual(value);
    }
  });

  it('refuses other times, days and equal open and close', () => {
    for (const value of [
      slot(7, '12:00', '13:00'),
      slot(-1, '12:00', '13:00'),
      slot(1.5, '12:00', '13:00'),
      slot(1, '24:00', '13:00'),
      slot(1, '9:00', '13:00'),
      slot(1, '12:60', '13:00'),
      slot(1, '12:00 pm', '13:00'),
      slot(1, '12:00', '12:00'),
      { ...slot(1, '12:00', '13:00'), note: 'x' },
    ]) {
      expect(openingHoursSlotSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });
});

describe('overlappingOpeningHours', () => {
  it('allows lunch and dinner, and times that only touch', () => {
    expect(
      overlappingOpeningHours([
        slot(1, '12:00', '15:00'),
        slot(1, '15:00', '18:00'),
        slot(1, '19:00', '23:00'),
      ]),
    ).toEqual([]);
  });

  it('finds an overlap on one day and reports the later slot', () => {
    expect(overlappingOpeningHours([slot(1, '12:00', '16:00'), slot(1, '15:00', '18:00')])).toEqual(
      [1],
    );
  });

  it('finds a past-midnight close that runs into the next day', () => {
    expect(overlappingOpeningHours([slot(5, '18:00', '02:00'), slot(6, '01:00', '05:00')])).toEqual(
      [1],
    );
    expect(overlappingOpeningHours([slot(5, '18:00', '02:00'), slot(6, '02:00', '05:00')])).toEqual(
      [],
    );
  });

  it('wraps Saturday night into Sunday morning', () => {
    expect(overlappingOpeningHours([slot(0, '01:00', '04:00'), slot(6, '20:00', '02:00')])).toEqual(
      [1],
    );
    expect(overlappingOpeningHours([slot(0, '12:00', '00:00'), slot(6, '12:00', '00:00')])).toEqual(
      [],
    );
  });

  it('accepts the demo restaurant: noon to midnight every day', () => {
    const week = [0, 1, 2, 3, 4, 5, 6].map((day) => slot(day, '12:00', '00:00'));
    expect(overlappingOpeningHours(week)).toEqual([]);
  });
});

describe('openingHoursSchema', () => {
  it('sorts by day and opening time', () => {
    expect(
      openingHoursSchema.parse([
        slot(2, '19:00', '23:00'),
        slot(0, '12:00', '15:00'),
        slot(2, '12:00', '15:00'),
      ]),
    ).toEqual([slot(0, '12:00', '15:00'), slot(2, '12:00', '15:00'), slot(2, '19:00', '23:00')]);
  });

  it('points at the overlapping slot', () => {
    const result = openingHoursSchema.safeParse([
      slot(3, '12:00', '16:00'),
      slot(3, '15:00', '18:00'),
    ]);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[1]]);
  });

  it('accepts no opening hours and refuses too many', () => {
    expect(openingHoursSchema.parse([])).toEqual([]);
    const many = Array.from({ length: MAX_OPENING_HOURS + 1 }, (_, i) =>
      slot(
        i % 7,
        `${String(Math.floor(i / 7)).padStart(2, '0')}:00`,
        `${String(Math.floor(i / 7)).padStart(2, '0')}:30`,
      ),
    );
    expect(openingHoursSchema.safeParse(many).success).toBe(false);
  });
});
