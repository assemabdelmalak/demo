import { z } from 'zod';

const MINUTES_PER_DAY = 1_440;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;

/** At most four opening times a day (lunch, dinner, late), seven days. */
export const MAX_OPENING_HOURS = 28;

/** A time of day on a 24-hour clock, `00:00` to `23:59`. Also used by menu schedules. */
export const timeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time like 23:30');
const timeSchema = timeOfDaySchema;

/**
 * One opening time in the restaurant's timezone (DATA_MODEL §3). `day` 0 is Sunday. A `close`
 * before `open` means the restaurant closes after midnight, on the next day.
 */
export const openingHoursSlotSchema = z
  .strictObject({
    day: z.number().int().min(0).max(6),
    open: timeSchema,
    close: timeSchema,
  })
  // Equal times would mean either closed or open all day; neither is what an owner types.
  .refine((slot) => slot.open !== slot.close, {
    error: 'Opening and closing times must differ',
    path: ['close'],
  });
export type OpeningHoursSlot = z.infer<typeof openingHoursSlotSchema>;

function minutes(time: string): number {
  const [hours = 0, mins = 0] = time.split(':').map(Number);
  return hours * 60 + mins;
}

/** The slot as minutes since Sunday 00:00, split in two where it runs past Saturday midnight. */
function weekIntervals(slot: OpeningHoursSlot): [number, number][] {
  const start = slot.day * MINUTES_PER_DAY + minutes(slot.open);
  const closeMinutes = minutes(slot.close);
  const length =
    closeMinutes > minutes(slot.open)
      ? closeMinutes - minutes(slot.open)
      : closeMinutes + MINUTES_PER_DAY - minutes(slot.open);
  const end = start + length;
  return end <= MINUTES_PER_WEEK
    ? [[start, end]]
    : [
        [start, MINUTES_PER_WEEK],
        [0, end - MINUTES_PER_WEEK],
      ];
}

/**
 * Indexes of slots that overlap an earlier slot, including a past-midnight closing that runs
 * into the next day's first opening (Saturday into Sunday too). Touching ends (closes 15:00,
 * opens 15:00) do not overlap.
 */
export function overlappingOpeningHours(slots: readonly OpeningHoursSlot[]): number[] {
  const intervals = slots.flatMap((slot, index) =>
    weekIntervals(slot).map(([start, end]) => ({ start, end, index })),
  );
  const overlapping = new Set<number>();
  for (const [i, a] of intervals.entries()) {
    for (const b of intervals.slice(i + 1)) {
      if (a.index !== b.index && a.start < b.end && b.start < a.end) {
        overlapping.add(Math.max(a.index, b.index));
      }
    }
  }
  return [...overlapping].sort((x, y) => x - y);
}

/** Opening hours as stored: no overlaps, sorted by day and opening time. */
export const openingHoursSchema = z
  .array(openingHoursSlotSchema)
  .max(MAX_OPENING_HOURS)
  .superRefine((slots, ctx) => {
    for (const index of overlappingOpeningHours(slots)) {
      ctx.addIssue({ code: 'custom', path: [index], message: 'Overlaps another opening time' });
    }
  })
  // `overwrite`, not `transform`: the type stays the same, so OpenAPI can still describe it.
  .overwrite((slots) =>
    [...slots].sort((a, b) => a.day - b.day || minutes(a.open) - minutes(b.open)),
  );
export type OpeningHours = z.infer<typeof openingHoursSchema>;
