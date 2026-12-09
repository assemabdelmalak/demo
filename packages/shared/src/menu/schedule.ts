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
