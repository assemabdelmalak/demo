import { type components } from '@radd/api-client';
import {
  ALLERGEN_CODES,
  ALLERGEN_STATUSES,
  type AllergenCode,
  type AllergenStatus,
  type Locale,
  LOCALES,
} from '@radd/shared';

import { type Failure, isCode } from './auth-errors';
import { localizedFromForm, type LocalizedForm, localizedToForm } from './restaurant-settings';

export type DishAllergens = components['schemas']['DishAllergensDto'];
export type DishAllergen = DishAllergens['allergens'][number];
export type AllergenMatrix = components['schemas']['AllergenMatrixDto'];
export type AllergenSuggestion = NonNullable<DishAllergen['suggestion']>;
export type SuggestionRun = components['schemas']['AllergenSuggestionRunDto'];
export type SuggestionResult = NonNullable<SuggestionRun['result']>;
export type SetAllergensBody = components['schemas']['SetDishAllergensDto'];
export type MatrixFilter = 'needs_confirmation' | 'confirmed' | 'has_unknown';

/**
 * The message for a confirmation the API refused because of the dish itself, after which the
 * screen reloads it; null for any other failure, which the dialog shows in place. An incomplete
 * dish gets its own message: the reload marks each allergen still without a status, so the
 * message points at them. The screens only offer Confirm once all 14 are chosen, so this is the
 * API's backstop rather than an everyday path.
 */
export function confirmRefusal(failure: Failure): 'incompleteToast' | 'changedToast' | null {
  if (isCode(failure, 'ALLERGENS_INCOMPLETE')) return 'incompleteToast';
  if (isCode(failure, 'ALLERGENS_CHANGED') || isCode(failure, 'NOT_FOUND')) return 'changedToast';
  return null;
}

/** The matrix's filters, in the order its chips show them (AS §3.8). */
export const MATRIX_FILTERS: readonly MatrixFilter[] = [
  'needs_confirmation',
  'confirmed',
  'has_unknown',
];

/** One change the owner made to one allergen of a dish: a status, a note (null removes it), or both. */
export interface AllergenChange {
  allergen: AllergenCode;
  status?: AllergenStatus;
  notes?: Partial<Record<Locale, string>> | null;
}

/** The console's language, which allergen names and lists follow. */
export function consoleLocale(locale: string): Locale {
  return LOCALES.find((candidate) => candidate === locale) ?? 'en';
}

/** Adds a change to what waits to be sent for a dish; a later change to the same row wins. */
export function mergeChange(
  body: SetAllergensBody | undefined,
  change: AllergenChange,
): SetAllergensBody {
  const next: SetAllergensBody = { ...body };
  if (change.status !== undefined) {
    next.statuses = { ...body?.statuses, [change.allergen]: change.status };
  }
  if (change.notes !== undefined) {
    next.notes = {
      ...body?.notes,
      [change.allergen]: change.notes as Record<string, string> | null,
    };
  }
  return next;
}

/**
 * Where a dish's allergens stand for its owner (ALLERGEN_SAFETY §3):
 * - `confirmed`: the confirmation stands; diners see these statuses after the next publish;
 * - `needs_reconfirmation`: it was confirmed, and a change since cleared that (§3.5);
 * - `ready`: all 14 are chosen and were never confirmed;
 * - `incomplete`: some are not chosen yet, so it cannot be confirmed.
 */
export type AllergenState = 'confirmed' | 'needs_reconfirmation' | 'ready' | 'incomplete';

export function allergenState(
  dish: Pick<DishAllergens, 'confirmed' | 'allSet' | 'allergensLastConfirmedAt'>,
): AllergenState {
  if (dish.confirmed) return 'confirmed';
  if (dish.allergensLastConfirmedAt) return 'needs_reconfirmation';
  return dish.allSet ? 'ready' : 'incomplete';
}

/** How many of the 14 have an explicitly chosen status (`unknown` chosen on purpose counts). */
export function chosenCount(dish: Pick<DishAllergens, 'allergens'>): number {
  return dish.allergens.filter((row) => row.statusSetAt !== null).length;
}

/** The status a row shows: none while never chosen, so nothing looks pre-selected. */
export function shownStatus(row: Pick<DishAllergen, 'status' | 'statusSetAt'>) {
  return row.statusSetAt === null ? null : row.status;
}

/**
 * The next status when a matrix cell is tapped. A cell never chosen becomes "contains", so a
 * stray tap leaves the most careful answer, never "not present"; then may contain, not present,
 * not known, and round again.
 */
export function nextStatus(row: Pick<DishAllergen, 'status' | 'statusSetAt'>): AllergenStatus {
  const shown = shownStatus(row);
  if (shown === null) return 'contains';
  const order: readonly AllergenStatus[] = ['contains', 'may_contain', 'free', 'unknown'];
  return order[(order.indexOf(shown) + 1) % order.length] ?? 'contains';
}

/**
 * The dish as it will be once a status or note is saved, shown at once while the save runs. Any
 * change clears a standing confirmation, as the API will (the fingerprint covers statuses and
 * notes); the API's answer replaces this.
 */
export function withChange(
  dish: DishAllergens,
  change: AllergenChange,
  now: string,
): DishAllergens {
  const allergens = dish.allergens.map((row) => {
    if (row.allergen !== change.allergen) return row;
    const status =
      change.status !== undefined && (row.status !== change.status || !row.statusSetAt)
        ? { status: change.status, statusSetAt: now }
        : null;
    const notes =
      change.notes !== undefined && !sameNotes(row.notes, change.notes)
        ? { notes: change.notes }
        : null;
    return status || notes ? { ...row, ...status, ...notes } : row;
  });
  if (allergens.every((row, index) => row === dish.allergens[index])) return dish;
  const allSet = allergens.every((row) => row.statusSetAt !== null);
  if (!dish.confirmed) return { ...dish, allergens, allSet };
  return {
    ...dish,
    allergens: allergens.map((row) => ({ ...row, confirmedAt: null })),
    allSet,
    confirmed: false,
    allergensConfirmedAt: null,
    allergensNeedReview: true,
  };
}

/** The same note: equal text in every language, empty languages ignored. */
export function sameNotes(
  a: Partial<Record<string, string>> | null,
  b: Partial<Record<string, string>> | null,
): boolean {
  const clean = (value: Partial<Record<string, string>> | null) =>
    JSON.stringify(
      Object.entries(value ?? {})
        .filter(([, text]) => text !== undefined && text.trim() !== '')
        .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
    );
  return clean(a) === clean(b);
}

/** A row's note as form fields, one per language. */
export function notesToForm(notes: DishAllergen['notes']): LocalizedForm {
  return localizedToForm(notes);
}

/** The note a form saves: null when every language is empty, which removes it. */
export function notesFromForm(form: LocalizedForm): Partial<Record<Locale, string>> | null {
  const value = localizedFromForm(form);
  if (!value) return null;
  return Object.fromEntries(Object.entries(value).map(([locale, text]) => [locale, text.trim()]));
}

/**
 * The suggestion to offer beside a row, if any: never one that says what the row already says.
 * It is shown as a chip the owner taps to accept, never as a choice already made (AS §3.2).
 */
export function suggestionFor(row: DishAllergen): AllergenSuggestion | null {
  const suggestion = row.suggestion;
  if (!suggestion) return null;
  return shownStatus(row) === suggestion.status ? null : suggestion;
}

/**
 * The suggestions a dish still waits on, for the list above the matrix (ADR-080): for an allergen
 * without a status, and for one the owner said is not present, which is worth a second look. Not once
 * the dish is confirmed: the owner has vouched for all 14 then.
 */
export function openSuggestions(
  dish: Pick<DishAllergens, 'allergens' | 'confirmed'>,
): { allergen: AllergenCode; suggestion: AllergenSuggestion }[] {
  if (dish.confirmed) return [];
  return dish.allergens.flatMap((row) => {
    const shown = shownStatus(row);
    return row.suggestion && (shown === null || shown === 'free')
      ? [{ allergen: row.allergen, suggestion: row.suggestion }]
      : [];
  });
}

/** What AI is asked about: the selected dishes, or else every dish that is not confirmed. */
export function dishesToSuggest(
  items: readonly DishAllergens[],
  selected: readonly DishAllergens[],
): string[] {
  const dishes = selected.length > 0 ? selected : items.filter((dish) => !dish.confirmed);
  return dishes.map((dish) => dish.itemId);
}

/** Two runs as one, when a menu needs several: the first reason something was left out is told. */
export function addResults(a: SuggestionResult, b: SuggestionResult): SuggestionResult {
  return {
    dishes: a.dishes + b.dishes,
    suggestions: a.suggestions + b.suggestions,
    left: a.left + b.left,
    failure: a.failure ?? b.failure,
  };
}

/** The 14 grouped by status in AS §1 order, for the confirmation summary. */
export function byStatus(
  dish: Pick<DishAllergens, 'allergens'>,
): { status: AllergenStatus; allergens: AllergenCode[] }[] {
  return ALLERGEN_STATUSES.map((status) => ({
    status,
    allergens: ALLERGEN_CODES.filter((code) =>
      dish.allergens.some((row) => row.allergen === code && row.status === status),
    ),
  })).filter((group) => group.allergens.length > 0);
}

/** The allergens a dish still needs a status for. */
export function missingAllergens(dish: Pick<DishAllergens, 'allergens'>): AllergenCode[] {
  return dish.allergens.filter((row) => row.statusSetAt === null).map((row) => row.allergen);
}

const hasUnknown = (dish: DishAllergens) => dish.allergens.some((row) => row.status === 'unknown');

/** The matrix rows a filter keeps, in menu order. */
export function filterMatrix(
  items: readonly DishAllergens[],
  filter: MatrixFilter | null,
): DishAllergens[] {
  if (filter === null) return [...items];
  if (filter === 'confirmed') return items.filter((dish) => dish.confirmed);
  if (filter === 'needs_confirmation') return items.filter((dish) => !dish.confirmed);
  return items.filter(hasUnknown);
}

/** The matrix's counters, over every dish whatever the filter, as the API counts them. */
export function matrixCounts(items: readonly DishAllergens[]): AllergenMatrix['counts'] {
  const confirmed = items.filter((dish) => dish.confirmed).length;
  return {
    dishes: items.length,
    confirmed,
    needsConfirmation: items.length - confirmed,
    hasUnknown: items.filter(hasUnknown).length,
  };
}

/** Replaces dishes by ID with their saved versions, keeping order. */
export function replaceDishes(
  items: readonly DishAllergens[],
  saved: readonly DishAllergens[],
): DishAllergens[] {
  const byId = new Map(saved.map((dish) => [dish.itemId, dish]));
  return items.map((dish) => byId.get(dish.itemId) ?? dish);
}

/** The fields of a dish in the menu editor that an allergen save or confirmation changes. */
export function itemFieldsOf(dish: DishAllergens) {
  return {
    allergensConfirmedAt: dish.allergensConfirmedAt,
    allergensNeedReview: dish.allergensNeedReview,
    allergensLastConfirmedAt: dish.allergensLastConfirmedAt,
    contentVersion: dish.contentVersion,
  };
}

// ── The matrix grid ─────────────────────────────────────────────────────────────────────────

/**
 * A cell of the matrix grid: column 0 is the row's checkbox, 1–14 the allergens in AS §1 order,
 * and 15 the Confirm button, which a confirmed dish does not have.
 */
export interface GridPosition {
  row: number;
  col: number;
}

export const CONFIRM_COLUMN = ALLERGEN_CODES.length + 1;

/** The last column a row has: a confirmed dish ends at its last allergen. */
export function lastColumn(dish: Pick<DishAllergens, 'confirmed'> | undefined): number {
  return dish?.confirmed ? ALLERGEN_CODES.length : CONFIRM_COLUMN;
}

/** The position kept in range when rows come and go (a filter, a confirmation). */
export function clampPosition(
  position: GridPosition,
  rows: readonly Pick<DishAllergens, 'confirmed'>[],
): GridPosition | null {
  if (rows.length === 0) return null;
  const row = Math.min(Math.max(position.row, 0), rows.length - 1);
  return { row, col: Math.min(Math.max(position.col, 0), lastColumn(rows[row])) };
}

/**
 * Where a key moves focus in the grid (WAI-ARIA grid pattern), or null for a key the grid does
 * not handle. Left and right follow the reading direction, so in Arabic the right arrow goes
 * back; Home and End go to the row's ends, with Ctrl to the grid's.
 */
export function gridMove(
  from: GridPosition,
  key: string,
  rows: readonly Pick<DishAllergens, 'confirmed'>[],
  options: { rtl: boolean; ctrl: boolean },
): GridPosition | null {
  const last = rows.length - 1;
  if (last < 0) return null;
  const at = (row: number, col: number) => clampPosition({ row, col }, rows);
  switch (key) {
    case 'ArrowUp':
      return at(from.row - 1, from.col);
    case 'ArrowDown':
      return at(from.row + 1, from.col);
    case 'ArrowLeft':
    case 'ArrowRight': {
      const forward = (key === 'ArrowRight') !== options.rtl;
      return at(from.row, from.col + (forward ? 1 : -1));
    }
    case 'Home':
      return options.ctrl ? at(0, 0) : at(from.row, 0);
    case 'End':
      return options.ctrl
        ? at(last, lastColumn(rows[last]))
        : at(from.row, lastColumn(rows[from.row]));
    default:
      return null;
  }
}
