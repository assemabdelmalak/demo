import {
  type AvailabilitySchedule,
  buildAvailabilitySource,
  type MenuSnapshotContent,
  type PublicAvailability,
  requiredChoiceSoldOut,
  resolveAvailability,
  selectableDish,
} from '@radd/shared';

/**
 * What diners cannot order right now, as the menu page shows it (ADR-050, P3-T02.c). The live
 * availability answer decides, not the snapshot: the kitchen's "86" switches and the schedules
 * evaluated on the restaurant's clock. Pure, for unit tests.
 */

/** How one dish row looks: as usual, sold out for today, or outside its own serving hours. */
export type DishState = 'available' | 'soldOut' | 'closed';

export interface MenuAvailability {
  /**
   * Dishes that cannot be ordered today: switched off ("86"), or with a required choice whose
   * options are all switched off (ADR-052).
   */
  soldOutItemIds: ReadonlySet<string>;
  /** Options switched off ("86"): the dish sheet shows them but they cannot be chosen. */
  soldOutOptionIds: ReadonlySet<string>;
  closedItemIds: ReadonlySet<string>;
  closedCategoryIds: ReadonlySet<string>;
}

/** Everything available: the answer could not be read, so nothing is marked from a guess. */
export const NOTHING_UNAVAILABLE: MenuAvailability = {
  soldOutItemIds: new Set(),
  soldOutOptionIds: new Set(),
  closedItemIds: new Set(),
  closedCategoryIds: new Set(),
};

/**
 * The live answer as the page reads it. The answer can be one version ahead of the menu the page
 * shows (a publish between the two reads); its IDs still name the same dishes, and an ID the
 * page does not show changes nothing.
 *
 * A dish whose required choice has run out (every side of the grill switched off) is sold out
 * too, worked out from `snapshot` by the same rule P4's order check uses (`requiredChoiceSoldOut`).
 */
export function menuAvailability(
  answer: PublicAvailability | null,
  snapshot: Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>,
): MenuAvailability {
  if (!answer) return NOTHING_UNAVAILABLE;
  const soldOutOptionIds = new Set(answer.unavailableOptionIds);
  const soldOutItemIds = new Set(answer.unavailableItemIds);
  if (soldOutOptionIds.size > 0) {
    for (const id of Object.keys(snapshot.items)) {
      const dish = selectableDish(snapshot, id);
      if (dish && requiredChoiceSoldOut(dish, soldOutOptionIds)) soldOutItemIds.add(id);
    }
  }
  return {
    soldOutItemIds,
    soldOutOptionIds,
    closedItemIds: new Set(answer.closedItemIds),
    closedCategoryIds: new Set(answer.closedCategoryIds),
  };
}

/**
 * The preview's availability: its draft has no live answer (the preview reads no tenant table,
 * ADR-041), so only the schedules count, evaluated now on the restaurant's clock. No dish is
 * sold out in a preview.
 */
export function scheduledAvailability(snapshot: MenuSnapshotContent, at: Date): MenuAvailability {
  // The rate and version play no part in which schedules are closed.
  const source = buildAvailabilitySource(
    { ...snapshot, version: 1 },
    { lbpRate: 1, unavailableItemIds: [], unavailableOptionIds: [] },
  );
  return menuAvailability(resolveAvailability(source, at), snapshot);
}

/** A switched-off dish is sold out even inside its hours: the kitchen's word wins. */
export function dishState(id: string, availability: MenuAvailability): DishState {
  if (availability.soldOutItemIds.has(id)) return 'soldOut';
  if (availability.closedItemIds.has(id)) return 'closed';
  return 'available';
}

/** One line of serving hours: the days (a run of three or more as a range) and the times. */
export interface ScheduleLine {
  /** Every day of the week, or the days in runs: `[{ from: 1, to: 5 }]` is Monday to Friday. */
  days: 'every' | { from: number; to: number }[];
  from: string;
  to: string;
}

/**
 * A schedule as diners read it, one line per window ("Mon–Fri 12:00–16:00"). Days start on
 * Monday, so a weekend window reads "Sat, Sun" rather than "Sun, Sat"; a run needs three days
 * to become a range, as people write it.
 */
export function scheduleLines(schedule: AvailabilitySchedule): ScheduleLine[] {
  return schedule.map((window) => {
    if (window.days.length === 7) return { days: 'every', from: window.from, to: window.to };
    // Monday first: Sunday (0) sorts last.
    const order = [...window.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const runs: { from: number; to: number }[] = [];
    for (const day of order) {
      const last = runs.at(-1);
      if (last && (last.to + 1) % 7 === day) last.to = day;
      else runs.push({ from: day, to: day });
    }
    const days = runs.flatMap((run) => {
      const length = ((run.to - run.from + 7) % 7) + 1;
      if (length >= 3) return [run];
      return length === 2
        ? [
            { from: run.from, to: run.from },
            { from: run.to, to: run.to },
          ]
        : [run];
    });
    return { days, from: window.from, to: window.to };
  });
}

/** A weekday's short name in the reader's language (0 is Sunday). 1 January 2023 was a Sunday. */
export function weekdayName(day: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2023, 0, 1 + day)),
  );
}

/**
 * The days of one line in words: "Every day", "Mon–Fri", "Sat, Sun". The words for "every day"
 * and the list separator come from the messages, so Arabic gets its own.
 */
export function scheduleDays(
  line: ScheduleLine,
  locale: string,
  words: { everyDay: string; separator: string },
): string {
  if (line.days === 'every') return words.everyDay;
  return line.days
    .map((run) =>
      run.from === run.to
        ? weekdayName(run.from, locale)
        : `${weekdayName(run.from, locale)}–${weekdayName(run.to, locale)}`,
    )
    .join(words.separator);
}
