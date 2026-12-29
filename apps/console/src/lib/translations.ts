import { type FieldValues, type UseFormReturn } from 'react-hook-form';

import { type components } from '@radd/api-client';
import {
  type Glossary,
  glossaryInputSchema,
  type GlossaryInput,
  type Locale,
  LOCALES,
  machineFields,
  machineLocales,
  type MarkedTexts,
  MAX_ORDERED_IDS,
  menuPart,
  type MenuPart,
  menuTexts,
  type TranslatedEntityKind,
} from '@radd/shared';

import { inputResolver } from './form-resolver';
import { type MenuCategory, type MenuDraft } from './menu-categories';
import { type DishForm, dishesByCategory, type MenuItem } from './menu-items';
import { type ModifierGroup } from './modifier-groups';
import { type LocalizedForm, localizedFromForm, localizedToForm } from './restaurant-settings';

/**
 * Translations in the menu editor (P6-T04.b, ADR-079): what misses a language, what AI wrote and nobody
 * checked, a drawer that is open while AI fills texts, and the owner's glossary. Pure, so the rules are
 * unit-tested without a browser.
 */

export type TranslationRun = components['schemas']['TranslationRunDto'];
export type TranslationResult = NonNullable<TranslationRun['result']>;
export type TranslationMarks = components['schemas']['AcceptedTranslationDto']['translationMeta'];

// ── What misses a language ──────────────────────────────────────────────────────────────────

export interface TranslationGaps {
  /** Empty texts that can be filled at once; one empty in two languages counts twice. */
  texts: number;
  /**
   * Dishes whose description or ingredients wait, because their allergens are confirmed and new words
   * would ask for that again (ADR-039). As many as one request takes.
   */
  waiting: string[];
}

export function translationGaps(draft: MenuDraft, part: MenuPart = {}): TranslationGaps {
  const { categories, items, groups } = menuPart(
    { categories: draft.categories, items: draft.items, groups: draft.modifierGroups },
    part,
  );
  const missing = (menu: Parameters<typeof menuTexts>[0]) =>
    menuTexts(menu, draft.enabledLocales, { clearConfirmations: false });
  return {
    texts: missing({ categories, items, groups }).texts.reduce(
      (sum, { into }) => sum + into.length,
      0,
    ),
    waiting: items
      .filter((item) => missing({ categories: [], items: [item], groups: [] }).confirmedDishes > 0)
      .map(({ id }) => id)
      .slice(0, MAX_ORDERED_IDS),
  };
}

// ── What AI wrote and nobody checked ────────────────────────────────────────────────────────

/** A category, dish or group of options with the machine's words in some language diners can choose. */
export type TranslationToCheck = {
  locales: Locale[];
} & (
  | { of: 'category'; entity: MenuCategory }
  | { of: 'item'; entity: MenuItem }
  | { of: 'group'; entity: ModifierGroup }
);

/** The languages of the menu in which AI wrote some of these texts. */
export function localesToCheck(of: MarkedTexts, enabledLocales: readonly string[]): Locale[] {
  return LOCALES.filter(
    (locale) => enabledLocales.includes(locale) && machineFields(of, locale).length > 0,
  );
}

/** All of them in menu order: each category, then its dishes; the groups of options last. */
export function translationsToCheck(draft: MenuDraft): TranslationToCheck[] {
  const dishes = dishesByCategory(draft.items);
  const locales = (of: MarkedTexts) => localesToCheck(of, draft.enabledLocales);
  return [
    ...draft.categories.flatMap((category): TranslationToCheck[] => [
      { of: 'category', entity: category, locales: locales(category) },
      ...(dishes.get(category.id) ?? []).map((item): TranslationToCheck => ({
        of: 'item',
        entity: item,
        locales: locales(item),
      })),
    ]),
    ...draft.modifierGroups.map((group): TranslationToCheck => ({
      of: 'group',
      entity: group,
      locales: locales(group),
    })),
  ].filter((one) => one.locales.length > 0);
}

/** The menu with the marks that are left on one of its entries. */
export function withMarks(
  draft: MenuDraft,
  of: TranslatedEntityKind,
  id: string,
  translationMeta: TranslationMarks,
): MenuDraft {
  const marked = <T extends { id: string }>(list: T[]): T[] =>
    list.map((one) => (one.id === id ? { ...one, translationMeta } : one));
  if (of === 'category') return { ...draft, categories: marked(draft.categories) };
  if (of === 'item') return { ...draft, items: marked(draft.items) };
  return { ...draft, modifierGroups: marked(draft.modifierGroups) };
}

/**
 * The translations of a dish's name and description that an edit leaves behind: somebody typed other
 * words in the language it was translated from, and the machine's old translation is still there.
 */
export function outdatedTranslations(
  item: MenuItem | null,
  form: Pick<DishForm, 'name' | 'description'>,
): { field: 'name' | 'description'; locale: Locale }[] {
  if (!item) return [];
  return (['name', 'description'] as const).flatMap((field) => {
    const saved = localizedToForm(item[field]);
    const typed = form[field];
    const changed = (locale: Locale) => typed[locale].trim() !== saved[locale].trim();
    const machine = machineLocales(item.translationMeta, field);
    if (!LOCALES.some((locale) => !machine.includes(locale) && changed(locale))) return [];
    return machine
      .filter((locale) => typed[locale].trim() !== '' && !changed(locale))
      .map((locale) => ({ field, locale }));
  });
}

// ── A form that is open while its texts change ──────────────────────────────────────────────

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isTexts = (value: unknown): value is Row =>
  isRow(value) && Object.keys(value).length === LOCALES.length && LOCALES.every((l) => l in value);
/** The saved size, ingredient or option that a row of a form stands for; none for a new one. */
const rowId = (row: unknown) => {
  if (!isRow(row)) return undefined;
  const id = row.variantId ?? row.ingredientId ?? row.optionId;
  return typeof id === 'string' && id !== '' ? id : undefined;
};

function rebaseValue(typed: unknown, before: unknown, after: unknown, deep: boolean): unknown {
  if (same(typed, before)) return after;
  if (Array.isArray(typed) && Array.isArray(before) && Array.isArray(after)) {
    const saved = (rows: readonly unknown[], id: string) => rows.find((row) => rowId(row) === id);
    return typed.map((row: unknown) => {
      const id = rowId(row);
      const was = id === undefined ? undefined : saved(before, id);
      const is = id === undefined ? undefined : saved(after, id);
      return was === undefined || is === undefined ? row : rebaseValue(row, was, is, true);
    });
  }
  if (isRow(typed) && isRow(before) && isRow(after) && (deep || isTexts(typed))) {
    return Object.fromEntries(
      Object.entries(typed).map(([key, value]) => [
        key,
        rebaseValue(value, before[key], after[key], false),
      ]),
    );
  }
  return typed;
}

/**
 * What a form shows after the dish, category or group behind it changed on the server, because AI filled
 * a language or somebody else saved it: the new value wherever the owner typed nothing, each language of
 * a text on its own, and what they typed everywhere else. Without it, saving one word would take away
 * a translation that arrived meanwhile.
 */
export function rebaseForm<F extends object>(typed: F, before: F, after: F): F {
  return rebaseValue(typed, before, after, true) as F;
}

type OpenForm<F extends FieldValues, C, O> = Pick<UseFormReturn<F, C, O>, 'getValues' | 'reset'>;

/** Takes into an open form what changed from `was` to `saved`. What the owner typed stays, and stays unsaved. */
export function takeIn<F extends FieldValues, C, O>(
  form: OpenForm<F, C, O>,
  was: F,
  saved: F,
): void {
  if (same(was, saved)) return;
  const next = rebaseForm(form.getValues(), was, saved);
  form.reset(saved);
  if (!same(next, saved)) form.reset(next, { keepDefaultValues: true });
}

// ── The glossary ────────────────────────────────────────────────────────────────────────────

export interface GlossaryForm {
  terms: { term: LocalizedForm; notes: string }[];
}

export const newTerm = (): GlossaryForm['terms'][number] => ({
  term: localizedToForm(null),
  notes: '',
});

export function glossaryToForm({
  terms,
}: {
  terms: readonly { term: Partial<Record<string, string>>; notes: string | null }[];
}): GlossaryForm {
  return {
    terms: terms.map(({ term, notes }) => ({ term: localizedToForm(term), notes: notes ?? '' })),
  };
}

/** What the form sends: the whole list, in its order. */
export function glossaryInput({ terms }: GlossaryForm): unknown {
  return {
    terms: terms.map(({ term, notes }) => ({
      term: localizedFromForm(term) ?? {},
      notes: notes.trim() === '' ? null : notes,
    })),
  };
}

/** "No word in any language" is said at the first language's field. */
export const glossaryPath = (path: string, defaultLocale: Locale) =>
  path.replace(/^(terms\.\d+\.term)$/, `$1.${defaultLocale}`);

export const glossaryResolver = (defaultLocale: Locale) =>
  inputResolver<GlossaryForm, GlossaryInput>(glossaryInputSchema, glossaryInput, {
    mapPath: (path) => glossaryPath(path, defaultLocale),
  });

export type { Glossary };
