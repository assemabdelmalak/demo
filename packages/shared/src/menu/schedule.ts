import { z } from 'zod';

import { timeOfDaySchema } from '../opening-hours.js';

/** Enough for breakfast, lunch and dinner on different days, and then some. */
export const MAX_SCHEDULE_WINDOWS = 14;

/**
 * When a category (or, from P2-T04, a dish) is offered, in the restaurant's timezone
 * (DATA_MODEL §6). Day 0 is Sunday. A `to` earlier than `from` runs past midnight into the next
 * day, as opening hours do. Windows may overlap: the category is offered during any of them.
 */
export const availabilityWindowSchema = z
  .strictObject({
    days: z
      .array(z.int().min(0).max(6))
      .min(1, 'Choose at least one day')
      .max(7)
      .refine((days) => new Set(days).size === days.length, { error: 'Each day only once' }),
    from: timeOfDaySchema,
    to: timeOfDaySchema,
  })
  // Equal times would mean either never or all day; "all day" is no schedule at all.
  .refine((window) => window.from !== window.to, {
    error: 'Start and end times must differ',
    path: ['to'],
  })
  // `overwrite`, not `transform`, so OpenAPI still describes the type.
  .overwrite((window) => ({ ...window, days: [...window.days].sort((a, b) => a - b) }));
export type AvailabilityWindow = z.infer<typeof availabilityWindowSchema>;

/** At least one window; "always offered" is stored as `null`, not as an empty list. */
export const availabilityScheduleSchema = z
  .array(availabilityWindowSchema)
  .min(1)
  .max(MAX_SCHEDULE_WINDOWS);
export type AvailabilitySchedule = z.infer<typeof availabilityScheduleSchema>;

const WEEKDAYS: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const localClocks = new Map<string, Intl.DateTimeFormat>();

/** Day of the week (0 = Sunday) and minutes since midnight at `at`, on `timeZone`'s clock. */
export function localWeekTime(at: Date, timeZone: string): { day: number; minute: number } {
  let clock = localClocks.get(timeZone);
  if (!clock) {
    // `en-US` with `h23` gives `Sun`…`Sat` and 00–23 hours on every platform.
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    localClocks.set(timeZone, clock);
  }
  const parts = Object.fromEntries(clock.formatToParts(at).map((part) => [part.type, part.value]));
  const day = WEEKDAYS[parts.weekday ?? ''];
  if (day === undefined) throw new RangeError(`Unexpected weekday for ${timeZone}`);
  return { day, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

function minutesOf(time: string): number {
  const [hours = 0, mins = 0] = time.split(':').map(Number);
  return hours * 60 + mins;
}

/**
 * Whether a schedule offers its category or dish at `at`, on the restaurant's clock (ADR-042).
 * `null` means always. A window runs from `from` up to, not including, `to`; one whose `to` is
 * earlier runs past midnight, so Friday 22:00–02:00 is also open at 01:00 on Saturday.
 */
export function isWithinSchedule(
  schedule: AvailabilitySchedule | null,
  at: Date,
  timeZone: string,
): boolean {
  if (schedule === null) return true;
  const { day, minute } = localWeekTime(at, timeZone);
  const yesterday = (day + 6) % 7;
  return schedule.some((window) => {
    const from = minutesOf(window.from);
    const to = minutesOf(window.to);
    if (from < to) return window.days.includes(day) && minute >= from && minute < to;
    return (
      (window.days.includes(day) && minute >= from) ||
      (window.days.includes(yesterday) && minute < to)
    );
  });
}
