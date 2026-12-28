import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES, type AllergenCode, type AllergenStatus } from '@radd/shared';

import {
  addResults,
  allergenState,
  byStatus,
  chosenCount,
  clampPosition,
  CONFIRM_COLUMN,
  confirmRefusal,
  consoleLocale,
  type DishAllergen,
  type DishAllergens,
  dishesToSuggest,
  filterMatrix,
  gridMove,
  itemFieldsOf,
  lastColumn,
  matrixCounts,
  mergeChange,
  missingAllergens,
  nextStatus,
  notesFromForm,
  notesToForm,
  openSuggestions,
  replaceDishes,
  sameNotes,
  shownStatus,
  suggestionFor,
  withChange,
} from './allergens';

const SET_AT = '2026-12-01T09:00:00.000Z';
const NOW = '2026-12-10T12:00:00.000Z';
const HASH = 'a'.repeat(64);

function row(allergen: AllergenCode, overrides: Partial<DishAllergen> = {}): DishAllergen {
  return {
    allergen,
    status: 'unknown',
    statusSetAt: null,
    notes: null,
    confirmedAt: null,
    suggestion: null,
    ...overrides,
  };
}

/** A dish with every row chosen as `statuses` says (default: not present), or none chosen. */
function dish(
  overrides: Partial<DishAllergens> = {},
  statuses: Partial<Record<AllergenCode, AllergenStatus>> | 'none' = {},
): DishAllergens {
  const allergens = ALLERGEN_CODES.map((code) =>
    statuses === 'none'
      ? row(code)
      : row(code, { status: statuses[code] ?? 'free', statusSetAt: SET_AT }),
  );
  return {
    itemId: '0199f2a4-5b6c-7d8e-9f01-23456789aaaa',
    categoryId: '0199f2a4-5b6c-7d8e-9f01-23456789abcd',
    name: { en: 'Hummus' },
    allergens,
    allSet: statuses !== 'none',
    confirmed: false,
    allergensConfirmedAt: null,
    allergensNeedReview: true,
    allergensLastConfirmedAt: null,
    contentVersion: 3,
    basisHash: HASH,
    ...overrides,
  };
}

function confirmedDish(statuses: Partial<Record<AllergenCode, AllergenStatus>> = {}) {
  const base = dish(
    {
      confirmed: true,
      allergensConfirmedAt: SET_AT,
      allergensLastConfirmedAt: SET_AT,
      allergensNeedReview: false,
    },
    statuses,
  );
  return { ...base, allergens: base.allergens.map((entry) => ({ ...entry, confirmedAt: SET_AT })) };
}

describe('where a dish stands', () => {
  it('tells never confirmed from confirmed once and changed since (AS §3.5)', () => {
    expect(allergenState(dish({}, 'none'))).toBe('incomplete');
    expect(allergenState(dish())).toBe('ready');
    expect(allergenState(confirmedDish())).toBe('confirmed');
    expect(allergenState(dish({ allergensLastConfirmedAt: SET_AT }))).toBe('needs_reconfirmation');
    // Cleared by a change that also left a row not chosen: still "confirm again", not "new".
    expect(allergenState(dish({ allergensLastConfirmedAt: SET_AT, allSet: false }))).toBe(
      'needs_reconfirmation',
    );
  });

  it('counts only statuses the owner chose, "not known" included', () => {
    expect(chosenCount(dish({}, 'none'))).toBe(0);
    expect(chosenCount(dish({}, { sesame: 'unknown' }))).toBe(14);
    const partly = withChange(dish({}, 'none'), { allergen: 'gluten', status: 'unknown' }, NOW);
    expect(chosenCount(partly)).toBe(1);
    expect(missingAllergens(partly)).toEqual(ALLERGEN_CODES.filter((code) => code !== 'gluten'));
  });

  it('shows nothing chosen for a row never chosen, whatever its stored default', () => {
    expect(shownStatus(row('milk'))).toBeNull();
    expect(shownStatus(row('milk', { status: 'free', statusSetAt: SET_AT }))).toBe('free');
  });
});

describe('the matrix cell cycle', () => {
  it('starts at "contains", never at "not present", then goes round', () => {
    expect(nextStatus(row('eggs'))).toBe('contains');
    // A row never chosen whose stored default is "not present" still starts at "contains".
    expect(nextStatus(row('eggs', { status: 'free' }))).toBe('contains');
    const seen: AllergenStatus[] = [];
    let current = row('eggs', { status: 'contains', statusSetAt: SET_AT });
    for (let step = 0; step < 4; step += 1) {
      const next = nextStatus(current);
      seen.push(next);
      current = { ...current, status: next };
    }
    expect(seen).toEqual(['may_contain', 'free', 'unknown', 'contains']);
  });
});

describe('a change shown before the save answers', () => {
  it('sets the status and when it was chosen', () => {
    const next = withChange(dish({}, 'none'), { allergen: 'sesame', status: 'contains' }, NOW);
    expect(next.allergens.find((entry) => entry.allergen === 'sesame')).toMatchObject({
      status: 'contains',
      statusSetAt: NOW,
    });
    expect(next.allSet).toBe(false);
  });

  it('becomes complete on the 14th choice', () => {
    let current = dish({}, 'none');
    for (const code of ALLERGEN_CODES) {
      current = withChange(current, { allergen: code, status: 'free' }, NOW);
    }
    expect(current.allSet).toBe(true);
  });

  it('counts choosing the stored default on a new dish as a choice', () => {
    // A new dish stores "not known" without anyone choosing it; choosing it is a real change.
    const next = withChange(dish({}, 'none'), { allergen: 'milk', status: 'unknown' }, NOW);
    expect(next).not.toBe(dish({}, 'none'));
    expect(next.allergens.find((entry) => entry.allergen === 'milk')?.statusSetAt).toBe(NOW);
  });

  it('clears a standing confirmation, as the API will', () => {
    const next = withChange(confirmedDish(), { allergen: 'milk', status: 'may_contain' }, NOW);
    expect(next).toMatchObject({
      confirmed: false,
      allergensConfirmedAt: null,
      allergensNeedReview: true,
      allergensLastConfirmedAt: SET_AT,
    });
    expect(next.allergens.every((entry) => entry.confirmedAt === null)).toBe(true);
    expect(allergenState(next)).toBe('needs_reconfirmation');
  });

  it('changes nothing, and keeps the confirmation, when nothing changes', () => {
    const confirmed = confirmedDish({ milk: 'contains' });
    expect(withChange(confirmed, { allergen: 'milk', status: 'contains' }, NOW)).toBe(confirmed);
    expect(withChange(confirmed, { allergen: 'milk', notes: null }, NOW)).toBe(confirmed);
  });

  it('sets and removes a note', () => {
    const noted = withChange(
      dish(),
      { allergen: 'tree_nuts', notes: { en: 'Pine nuts on top' } },
      NOW,
    );
    expect(noted.allergens.find((entry) => entry.allergen === 'tree_nuts')?.notes).toEqual({
      en: 'Pine nuts on top',
    });
    const removed = withChange(noted, { allergen: 'tree_nuts', notes: null }, NOW);
    expect(removed.allergens.find((entry) => entry.allergen === 'tree_nuts')?.notes).toBeNull();
  });
});

describe('what waits to be sent', () => {
  it('merges changes per allergen, the later one winning', () => {
    let body = mergeChange(undefined, { allergen: 'milk', status: 'contains' });
    body = mergeChange(body, { allergen: 'eggs', status: 'free' });
    body = mergeChange(body, { allergen: 'milk', status: 'may_contain' });
    body = mergeChange(body, { allergen: 'eggs', notes: { en: 'Brushed on the bread' } });
    body = mergeChange(body, { allergen: 'fish', notes: null });
    expect(body).toEqual({
      statuses: { milk: 'may_contain', eggs: 'free' },
      notes: { eggs: { en: 'Brushed on the bread' }, fish: null },
    });
  });

  it('leaves out what was not changed', () => {
    expect(mergeChange(undefined, { allergen: 'milk', status: 'contains' })).toEqual({
      statuses: { milk: 'contains' },
    });
  });
});

describe('notes', () => {
  it('compares by text, ignoring empty languages and order', () => {
    expect(sameNotes({ en: 'a', ar: 'ب' }, { ar: 'ب', en: 'a' })).toBe(true);
    expect(sameNotes({ en: 'a', ar: '' }, { en: 'a' })).toBe(true);
    expect(sameNotes(null, { en: '  ' })).toBe(true);
    expect(sameNotes({ en: 'a' }, { en: 'b' })).toBe(false);
  });

  it('round-trips through the form, and an empty form removes the note', () => {
    const form = notesToForm({ en: 'Pine nuts', ar: 'صنوبر' });
    expect(form).toMatchObject({ en: 'Pine nuts', ar: 'صنوبر' });
    expect(notesFromForm({ ...form, en: '  Pine nuts  ' })).toEqual({
      en: 'Pine nuts',
      ar: 'صنوبر',
    });
    expect(notesFromForm(notesToForm(null))).toBeNull();
  });
});

describe('suggestions', () => {
  const suggestion = {
    status: 'contains' as const,
    source: 'ai' as const,
    reason: { en: 'The menu names tahini', ar: 'القائمة تذكر الطحينة' },
    confidence: null,
  };

  it('offers a suggestion that differs from what the row shows', () => {
    expect(suggestionFor(row('sesame', { suggestion }))).toEqual(suggestion);
    // The stored default of a row never chosen is not shown, so a matching suggestion still is.
    expect(suggestionFor(row('sesame', { status: 'contains', suggestion }))).toEqual(suggestion);
  });

  it('hides one the owner has already chosen, and never offers what is not there', () => {
    expect(
      suggestionFor(row('sesame', { status: 'contains', statusSetAt: SET_AT, suggestion })),
    ).toBeNull();
    expect(suggestionFor(row('sesame'))).toBeNull();
  });

  const withSesame = (change: Partial<DishAllergen>, of: Partial<DishAllergens> = {}) => {
    const base = dish(of);
    return {
      ...base,
      allergens: base.allergens.map((entry) =>
        entry.allergen === 'sesame' ? { ...entry, suggestion, ...change } : entry,
      ),
    };
  };

  it('waits for an allergen without a status, and for one said to be not present', () => {
    const waiting = [{ allergen: 'sesame', suggestion }];
    expect(openSuggestions(withSesame({ status: 'unknown', statusSetAt: null }))).toEqual(waiting);
    // The owner says it is not there and AI says it is: worth a second look before confirming.
    expect(openSuggestions(withSesame({ status: 'free' }))).toEqual(waiting);
  });

  it('is settled by any careful answer, and by a confirmation', () => {
    for (const status of ['contains', 'may_contain', 'unknown'] as const) {
      expect(openSuggestions(withSesame({ status })), status).toEqual([]);
    }
    expect(openSuggestions(withSesame({ status: 'free' }, { confirmed: true }))).toEqual([]);
    expect(openSuggestions(dish())).toEqual([]);
  });

  it('is asked for the selected dishes, or else for all that are not confirmed', () => {
    const [one, two, three] = [
      dish({ itemId: 'one' }),
      dish({ itemId: 'two', confirmed: true }),
      dish({ itemId: 'three' }),
    ];
    expect(dishesToSuggest([one, two, three], [])).toEqual(['one', 'three']);
    expect(dishesToSuggest([one, two, three], [two])).toEqual(['two']);
    expect(dishesToSuggest([two], [])).toEqual([]);
  });

  it('adds up the runs of a long menu', () => {
    const first = { dishes: 500, suggestions: 90, left: 0, failure: null };
    const second = { dishes: 3, suggestions: 1, left: 2, failure: 'ai_limit_reached' as const };
    const both = { dishes: 503, suggestions: 91, left: 2, failure: 'ai_limit_reached' };
    expect(addResults(first, second)).toEqual(both);
    expect(addResults(second, first)).toEqual(both);
  });
});

describe('the confirmation summary', () => {
  it('groups the 14 by status in AS §1 order, leaving out empty groups', () => {
    const groups = byStatus(dish({}, { sesame: 'contains', gluten: 'contains', milk: 'unknown' }));
    expect(groups.map((group) => group.status)).toEqual(['contains', 'free', 'unknown']);
    expect(groups[0]?.allergens).toEqual(['gluten', 'sesame']);
    expect(groups.flatMap((group) => group.allergens)).toHaveLength(14);
  });
});

describe('a refused confirmation', () => {
  const code = (value: string) => ({ kind: 'code', code: value, status: 409 }) as const;

  it('says the dish changed, or that statuses are missing, before the screen reloads it', () => {
    expect(confirmRefusal(code('ALLERGENS_CHANGED'))).toBe('changedToast');
    expect(confirmRefusal({ ...code('NOT_FOUND'), status: 404 })).toBe('changedToast');
    expect(confirmRefusal(code('ALLERGENS_INCOMPLETE'))).toBe('incompleteToast');
  });

  it('leaves any other failure to the dialog', () => {
    expect(confirmRefusal(code('VALIDATION_FAILED'))).toBeNull();
    expect(confirmRefusal({ kind: 'network' })).toBeNull();
    expect(confirmRefusal({ kind: 'rate-limited', retryAfterSeconds: 3 })).toBeNull();
  });
});

describe('the matrix', () => {
  const ready = dish({ itemId: '0199f2a4-5b6c-7d8e-9f01-23456789aaa1' });
  const unknown = dish({ itemId: '0199f2a4-5b6c-7d8e-9f01-23456789aaa2' }, { milk: 'unknown' });
  const done = {
    ...confirmedDish({ sesame: 'contains' }),
    itemId: '0199f2a4-5b6c-7d8e-9f01-23456789aaa3',
  };
  const fresh = dish({ itemId: '0199f2a4-5b6c-7d8e-9f01-23456789aaa4' }, 'none');
  const items = [ready, unknown, done, fresh];

  it('filters in menu order', () => {
    expect(filterMatrix(items, null)).toEqual(items);
    expect(filterMatrix(items, 'confirmed')).toEqual([done]);
    expect(filterMatrix(items, 'needs_confirmation')).toEqual([ready, unknown, fresh]);
    // A row never chosen stores "not known", and the API counts it so too.
    expect(filterMatrix(items, 'has_unknown')).toEqual([unknown, fresh]);
  });

  it('counts every dish whatever the filter', () => {
    expect(matrixCounts(items)).toEqual({
      dishes: 4,
      confirmed: 1,
      needsConfirmation: 3,
      hasUnknown: 2,
    });
  });

  it('puts saved dishes in place, keeping the order', () => {
    const saved = { ...unknown, confirmed: true };
    expect(replaceDishes(items, [saved])).toEqual([ready, saved, done, fresh]);
  });
});

describe('the menu editor copy of a dish', () => {
  it('takes the confirmation and version from an allergen answer', () => {
    expect(itemFieldsOf(confirmedDish())).toEqual({
      allergensConfirmedAt: SET_AT,
      allergensNeedReview: false,
      allergensLastConfirmedAt: SET_AT,
      contentVersion: 3,
    });
  });
});

describe('the console language', () => {
  it('names allergens in the console language, English otherwise', () => {
    expect(consoleLocale('ar')).toBe('ar');
    expect(consoleLocale('en')).toBe('en');
    expect(consoleLocale('de')).toBe('en');
  });
});

describe('moving in the matrix grid', () => {
  // Three rows: open, confirmed (no Confirm button), open.
  const rows = [{ confirmed: false }, { confirmed: true }, { confirmed: false }];
  const ltr = { rtl: false, ctrl: false };

  it('has a Confirm column only where the dish is not confirmed', () => {
    expect(CONFIRM_COLUMN).toBe(15);
    expect(lastColumn({ confirmed: false })).toBe(15);
    expect(lastColumn({ confirmed: true })).toBe(14);
  });

  it('moves one cell with the arrows, stopping at the edges', () => {
    expect(gridMove({ row: 0, col: 1 }, 'ArrowRight', rows, ltr)).toEqual({ row: 0, col: 2 });
    expect(gridMove({ row: 0, col: 1 }, 'ArrowDown', rows, ltr)).toEqual({ row: 1, col: 1 });
    expect(gridMove({ row: 0, col: 0 }, 'ArrowLeft', rows, ltr)).toEqual({ row: 0, col: 0 });
    expect(gridMove({ row: 0, col: 3 }, 'ArrowUp', rows, ltr)).toEqual({ row: 0, col: 3 });
    expect(gridMove({ row: 2, col: 15 }, 'ArrowRight', rows, ltr)).toEqual({ row: 2, col: 15 });
    expect(gridMove({ row: 2, col: 3 }, 'ArrowDown', rows, ltr)).toEqual({ row: 2, col: 3 });
  });

  it('reverses left and right in Arabic', () => {
    const rtl = { rtl: true, ctrl: false };
    expect(gridMove({ row: 0, col: 2 }, 'ArrowLeft', rows, rtl)).toEqual({ row: 0, col: 3 });
    expect(gridMove({ row: 0, col: 2 }, 'ArrowRight', rows, rtl)).toEqual({ row: 0, col: 1 });
  });

  it("steps off a Confirm button onto a confirmed row's last allergen", () => {
    expect(gridMove({ row: 0, col: 15 }, 'ArrowDown', rows, ltr)).toEqual({ row: 1, col: 14 });
  });

  it('goes to the ends of the row, or of the grid with Ctrl', () => {
    expect(gridMove({ row: 1, col: 5 }, 'Home', rows, ltr)).toEqual({ row: 1, col: 0 });
    expect(gridMove({ row: 1, col: 5 }, 'End', rows, ltr)).toEqual({ row: 1, col: 14 });
    expect(gridMove({ row: 1, col: 5 }, 'Home', rows, { ...ltr, ctrl: true })).toEqual({
      row: 0,
      col: 0,
    });
    expect(gridMove({ row: 1, col: 5 }, 'End', rows, { ...ltr, ctrl: true })).toEqual({
      row: 2,
      col: 15,
    });
  });

  it('leaves other keys alone, and has nowhere to go without rows', () => {
    expect(gridMove({ row: 0, col: 1 }, 'Enter', rows, ltr)).toBeNull();
    expect(gridMove({ row: 0, col: 1 }, 'ArrowDown', [], ltr)).toBeNull();
  });

  it('keeps the focused cell in range as rows come and go', () => {
    expect(clampPosition({ row: 5, col: 15 }, rows)).toEqual({ row: 2, col: 15 });
    expect(clampPosition({ row: 1, col: 15 }, rows)).toEqual({ row: 1, col: 14 });
    expect(clampPosition({ row: 0, col: 1 }, [])).toBeNull();
  });
});
