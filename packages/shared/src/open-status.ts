import { z } from 'zod';

import { localWeekTime } from './menu/schedule.js';
import { type OpeningHours } from './opening-hours.js';

const MINUTES_PER_DAY = 1_440;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;

/**
 * Whether a restaurant is open at a moment, on its own clock (UX §6.1 status line, ADR-049):
 * "Open until 23:30" or "Closed now · browsing only". `closesAt` is the local time the current
 * opening ends (following back-to-back openings, so 12:00–15:00 then 15:00–23:00 closes at
 * 23:00), null when it never ends; `opensAt` is the next opening when closed.
 */
export const openStatusSchema = z.object({
  isOpen: z.boolean(),
  // A description makes zod write `anyOf`, which @nestjs/swagger reads right (see `nullableText`).
  closesAt: z
    .string()
    .meta({ description: 'Local HH:MM it closes, while open; null when open round the clock' })
    .nullable(),
  /** The next opening (day 0 is Sunday, local `HH:MM`), while closed. */
  opensAt: z.object({ day: z.int().min(0).max(6), time: z.string() }).nullable(),
});
export type OpenStatus = z.infer<typeof openStatusSchema>;

const pad = (value: number) => String(value).padStart(2, '0');
const clock = (weekMinute: number) => {
  const minute = weekMinute % MINUTES_PER_DAY;
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
};

function minutes(time: string): number {
  const [hours = 0, mins = 0] = time.split(':').map(Number);
  return hours * 60 + mins;
}

/**
 * Every opening as `[start, end)` minutes since Sunday 00:00. One that runs past Saturday
 * midnight is split in two, so `end` never passes the end of the week.
 */
function weekIntervals(hours: OpeningHours): [number, number][] {
  return hours.flatMap((slot): [number, number][] => {
    const open = minutes(slot.open);
    const close = minutes(slot.close);
    const start = slot.day * MINUTES_PER_DAY + open;
    const end = start + (close > open ? close - open : close + MINUTES_PER_DAY - open);
    return end <= MINUTES_PER_WEEK
      ? [[start, end]]
      : [
          [start, MINUTES_PER_WEEK],
          [0, end - MINUTES_PER_WEEK],
        ];
  });
}

/**
 * Whether the restaurant is open at `at` on `timeZone`'s clock, or null when it has entered no
 * opening hours (then diners see no status at all, rather than a wrong "closed"). Pure: the API
 * and the diner work it out the same way, and a test passes the moment.
 */
export function openStatusAt(
  hours: OpeningHours,
  timeZone: string,
  at: Date = new Date(),
): OpenStatus | null {
  const intervals = weekIntervals(hours);
  if (intervals.length === 0) return null;
  const { day, minute } = localWeekTime(at, timeZone);
  const now = day * MINUTES_PER_DAY + minute;

  const current = intervals.find(([start, end]) => start <= now && now < end);
  if (current) {
    // Follow openings that start where this one ends, round the week at most once.
    let end = current[1];
    let travelled = end - now;
    for (;;) {
      const atEnd = end % MINUTES_PER_WEEK;
      const next = intervals.find(([start]) => start === atEnd);
      if (!next) break;
      travelled += next[1] - next[0];
      end = next[1];
      if (travelled >= MINUTES_PER_WEEK) return { isOpen: true, closesAt: null, opensAt: null };
    }
    return { isOpen: true, closesAt: clock(end % MINUTES_PER_WEEK), opensAt: null };
  }

  // The nearest start after now, round the week.
  let best = Number.POSITIVE_INFINITY;
  for (const [start] of intervals) {
    const ahead = (start - now + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
    if (ahead > 0 && ahead < best) best = ahead;
  }
  const next = (now + best) % MINUTES_PER_WEEK;
  return {
    isOpen: false,
    closesAt: null,
    opensAt: { day: Math.floor(next / MINUTES_PER_DAY), time: clock(next) },
  };
}
