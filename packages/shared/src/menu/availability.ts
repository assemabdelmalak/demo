import { z } from 'zod';

import {
  type AvailabilitySchedule,
  availabilityScheduleSchema,
  isWithinSchedule,
} from './schedule.js';

// Live availability (P2-T09, ADR-042). Postgres holds the "86" switches; the published snapshot
// holds the schedules and the timezone; the restaurant holds the LBP rate. The API puts the three
// together into one small "source", keeps a rebuildable copy of it in Valkey, and evaluates the
// schedules on every read, so a category closes on time whatever the cache holds.

/** `GET /v1/public/restaurants/{id}/availability`: what diners cannot order right now. */
export const publicAvailabilitySchema = z.object({
  /** The menu version these IDs belong to; a newer one means refetch the menu too. */
  version: z.int().min(1),
  /** Published dishes switched off ("86"), in menu order. */
  unavailableItemIds: z.array(z.uuid()),
  /** Published options switched off, in menu order. */
  unavailableOptionIds: z.array(z.uuid()),
  /** Categories whose schedule is closed at `at`, in menu order. */
  closedCategoryIds: z.array(z.uuid()),
  /** Dishes whose own schedule is closed at `at`, in menu order (their category may be open). */
  closedItemIds: z.array(z.uuid()),
  /** LBP per 1 USD, live (ADR-037). */
  lbpRate: z.int().positive(),
  /** When this was worked out. */
  at: z.iso.datetime(),
});
export type PublicAvailability = z.infer<typeof publicAvailabilitySchema>;

export const publicAvailabilityParamsSchema = z.strictObject({ restaurantId: z.uuid() });

const scheduledSchema = z.object({ id: z.uuid(), schedule: availabilityScheduleSchema });

/** What the API caches in Valkey: everything but the clock. */
export const availabilitySourceSchema = z.object({
  version: z.int().min(1),
  timezone: z.string(),
  lbpRate: z.int().positive(),
  unavailableItemIds: z.array(z.uuid()),
  unavailableOptionIds: z.array(z.uuid()),
  /** Only the categories and dishes that have a schedule, in menu order. */
  categorySchedules: z.array(scheduledSchema),
  itemSchedules: z.array(scheduledSchema),
});
export type AvailabilitySource = z.infer<typeof availabilitySourceSchema>;

/** The parts of a published snapshot that availability reads; a `MenuSnapshot` is one. */
export interface AvailabilitySnapshot {
  version: number;
  restaurant: { timezone: string };
  categories: readonly { id: string; schedule: AvailabilitySchedule | null; itemIds: string[] }[];
  items: Readonly<Record<string, { schedule: AvailabilitySchedule | null }>>;
  modifierGroups: Readonly<Record<string, { options: readonly { id: string }[] }>>;
}

/**
 * The source for one published version. Switched-off rows the version does not show (a dish
 * added since, or hidden) are left out, so the public answer never names an unpublished dish.
 */
export function buildAvailabilitySource(
  snapshot: AvailabilitySnapshot,
  live: {
    lbpRate: number;
    unavailableItemIds: Iterable<string>;
    unavailableOptionIds: Iterable<string>;
  },
): AvailabilitySource {
  const offItems = new Set(live.unavailableItemIds);
  const offOptions = new Set(live.unavailableOptionIds);
  const itemIds = snapshot.categories.flatMap((category) => category.itemIds);
  const optionIds = Object.values(snapshot.modifierGroups).flatMap((group) =>
    group.options.map((option) => option.id),
  );
  const scheduled = (
    entries: readonly { id: string; schedule: AvailabilitySchedule | null }[],
  ): { id: string; schedule: AvailabilitySchedule }[] =>
    entries.flatMap(({ id, schedule }) => (schedule ? [{ id, schedule }] : []));
  return {
    version: snapshot.version,
    timezone: snapshot.restaurant.timezone,
    lbpRate: live.lbpRate,
    unavailableItemIds: itemIds.filter((id) => offItems.has(id)),
    unavailableOptionIds: [...new Set(optionIds)].filter((id) => offOptions.has(id)),
    categorySchedules: scheduled(snapshot.categories),
    itemSchedules: scheduled(
      itemIds.flatMap((id) => {
        const item = snapshot.items[id];
        return item ? [{ id, schedule: item.schedule }] : [];
      }),
    ),
  };
}

/** The public answer at `at`: the cached source with its schedules evaluated now. */
export function resolveAvailability(source: AvailabilitySource, at: Date): PublicAvailability {
  const closed = (entries: readonly { id: string; schedule: AvailabilitySchedule }[]) =>
    entries
      .filter(({ schedule }) => !isWithinSchedule(schedule, at, source.timezone))
      .map(({ id }) => id);
  return {
    version: source.version,
    unavailableItemIds: source.unavailableItemIds,
    unavailableOptionIds: source.unavailableOptionIds,
    closedCategoryIds: closed(source.categorySchedules),
    closedItemIds: closed(source.itemSchedules),
    lbpRate: source.lbpRate,
    at: at.toISOString(),
  };
}
