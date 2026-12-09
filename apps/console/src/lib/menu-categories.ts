import { type components } from '@radd/api-client';
import {
  type CreateMenuCategoryInput,
  createMenuCategorySchema,
  defaultLanguageNameIssues,
  type KitchenStationInput,
  kitchenStationInputSchema,
  type Locale,
  MAX_SCHEDULE_WINDOWS,
} from '@radd/shared';

import { inputResolver } from './form-resolver';
import { type LocalizedForm, localizedFromForm, localizedToForm } from './restaurant-settings';

/**
 * The menu editor's categories and kitchen stations (P2-T03, ADR-038): what the forms hold, what
 * they send, and the small rules the list shows. Pure, so the rules are unit-tested without a
 * browser; the shared schemas check what is sent exactly as the API will.
 */

export type MenuDraft = components['schemas']['MenuDraftDto'];
export type MenuCategory = components['schemas']['MenuCategoryDto'];
export type KitchenStation = components['schemas']['KitchenStationDto'];

/** Monday first, as Lebanese menus list the week; the stored day numbers stay 0 = Sunday. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

export { MAX_SCHEDULE_WINDOWS };

/**
 * A name for the console's reader: in their language, else the restaurant's default language,
 * else any language it has. Empty only if the name has no text at all, which the API refuses.
 */
export function localizedName(
  name: Partial<Record<string, string>>,
  locale: string,
  defaultLocale: string,
): string {
  return (
    name[locale]?.trim() ||
    name[defaultLocale]?.trim() ||
    Object.values(name).find((value) => !!value?.trim()) ||
    ''
  );
}

// ── Category form ───────────────────────────────────────────────────────────────────────────

export interface ScheduleWindowForm {
  days: number[];
  from: string;
  to: string;
}

export interface CategoryForm {
  name: LocalizedForm;
  isVisible: boolean;
  /** Offered only at set times (the windows), or whenever the restaurant is open. */
  limited: boolean;
  windows: ScheduleWindowForm[];
  /** A station's ID, or empty for none. */
  kitchenStationId: string;
}

/** A day chip pressed: the day added, or removed if it was chosen. */
export function toggleDay(days: readonly number[], day: number): number[] {
  return days.includes(day)
    ? days.filter((chosen) => chosen !== day)
    : [...days, day].sort((a, b) => a - b);
}

/**
 * A weekday's name in the reader's language (0 = Sunday). 4 January 2026 was a Sunday; UTC keeps
 * the date from shifting with the browser's timezone.
 */
export function weekdayName(locale: string, day: number, style: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 0, 4 + day)),
  );
}

/** The first window an owner adds: every day over lunch, the most common limited menu. */
export function newScheduleWindow(): ScheduleWindowForm {
  return { days: [...WEEK], from: '12:00', to: '16:00' };
}

export function categoryToForm(category: MenuCategory | null): CategoryForm {
  const schedule = category?.availabilitySchedule ?? null;
  return {
    name: localizedToForm(category?.name ?? null),
    isVisible: category?.isVisible ?? true,
    limited: schedule !== null,
    windows: schedule ? schedule.map((window) => ({ ...window, days: [...window.days] })) : [],
    kitchenStationId: category?.kitchenStationId ?? '',
  };
}

/**
 * What the form sends. Every language's text goes, those the restaurant does not show yet
 * included, so saving never drops a name typed earlier. The windows go only when limited.
 */
export function categoryInput(form: CategoryForm): unknown {
  return {
    name: localizedFromForm(form.name) ?? {},
    isVisible: form.isVisible,
    availabilitySchedule: form.limited ? form.windows : null,
    kitchenStationId: form.kitchenStationId === '' ? null : form.kitchenStationId,
  };
}

/**
 * Moves an issue to the field that shows it: the schedule's to its window fields, and "no name
 * in any language" to the name in the default language, the one the owner must fill in.
 */
export function categoryPath(path: string, defaultLocale: Locale): string {
  if (path === 'name') return `name.${defaultLocale}`;
  if (path === 'availabilitySchedule') return 'windows';
  return path.replace(/^availabilitySchedule\./, 'windows.');
}

/** What the form sends; every field goes, on create and on save alike. */
export type CategoryInput = CreateMenuCategoryInput;

/** Checks the form as the API will, the name in the restaurant's default language included. */
export function categoryResolver(defaultLocale: Locale) {
  return inputResolver<CategoryForm, CategoryInput>(createMenuCategorySchema, categoryInput, {
    mapPath: (path) => categoryPath(path, defaultLocale),
    crossCheck: (input) => defaultLanguageNameIssues(input.name, defaultLocale),
  });
}

// ── Station form ────────────────────────────────────────────────────────────────────────────

export interface StationForm {
  name: LocalizedForm;
}

export function stationToForm(station: KitchenStation | null): StationForm {
  return { name: localizedToForm(station?.name ?? null) };
}

export function stationInput(form: StationForm): unknown {
  return { name: localizedFromForm(form.name) ?? {} };
}

/** A station needs a name in at least one language; "none" is shown at the default one. */
export function stationResolver(defaultLocale: Locale) {
  return inputResolver<StationForm, KitchenStationInput>(kitchenStationInputSchema, stationInput, {
    mapPath: (path) => (path === 'name' ? `name.${defaultLocale}` : path),
  });
}

// ── The list ────────────────────────────────────────────────────────────────────────────────

/**
 * A window's days as runs of consecutive days in Monday-first order, so the list can say
 * "Mon–Fri, Sun" instead of five names. Sunday ends the week: Sat–Sun is one run, Sun–Mon two.
 */
export function dayRuns(days: readonly number[]): number[][] {
  const chosen = new Set(days);
  const runs: number[][] = [];
  let run: number[] = [];
  for (const day of WEEK) {
    if (chosen.has(day)) {
      run.push(day);
    } else if (run.length > 0) {
      runs.push(run);
      run = [];
    }
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** The categories in a new order: `activeId` moved to where `overId` was. */
export function moveCategory<T extends { id: string }>(
  categories: readonly T[],
  activeId: string,
  overId: string,
): T[] {
  const from = categories.findIndex((category) => category.id === activeId);
  const to = categories.findIndex((category) => category.id === overId);
  if (from < 0 || to < 0 || from === to) return [...categories];
  const next = [...categories];
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

/** Where a category's dishes may go when it is deleted: any other category. */
export function moveTargets<T extends { id: string }>(categories: readonly T[], id: string): T[] {
  return categories.filter((category) => category.id !== id);
}
