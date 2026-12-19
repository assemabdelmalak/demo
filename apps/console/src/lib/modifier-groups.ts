import { toNestErrors, validateFieldsNatively } from '@hookform/resolvers';
import { type Resolver } from 'react-hook-form';
import { type z } from 'zod';

import { type components } from '@radd/api-client';
import {
  type AllergenCode,
  type Currency,
  type Locale,
  MAX_MODIFIER_OPTIONS,
  modifierGroupInputSchema,
  modifierGroupIssues,
  moneyInputValue,
  parseMoney,
  unfillableRequiredGroups,
} from '@radd/shared';

import { issueErrors } from './form-resolver';
import { type MenuDraft } from './menu-categories';
import { type MenuItem } from './menu-items';
import { parseWholeNumber } from './numbers';
import { type LocalizedForm, localizedFromForm, localizedToForm } from './restaurant-settings';

/**
 * Groups of options in the menu editor (P2-T05, ADR-038): what the group drawer holds, what it
 * sends, and how the menu page describes a group. Pure, so the rules are unit-tested without a
 * browser. Extra prices are typed as text and become whole minor units through `parseMoney`.
 */

export type ModifierGroup = components['schemas']['ModifierGroupDto'];
export type ModifierOption = ModifierGroup['options'][number];

export { MAX_MODIFIER_OPTIONS };

export interface OptionForm {
  /** The option's ID once saved, so orders that name it stay linked; empty for a new one. */
  optionId: string;
  name: LocalizedForm;
  /** The extra price as typed; empty means no extra charge. */
  price: string;
  isDefault: boolean;
  isAvailable: boolean;
  /** In the order of the 14 allergens. */
  addsAllergens: AllergenCode[];
}

export interface GroupForm {
  name: LocalizedForm;
  /** As typed; "0" makes the group optional. */
  minSelect: string;
  maxSelect: string;
  options: OptionForm[];
}

export function newOption(): OptionForm {
  return {
    optionId: '',
    name: localizedToForm(null),
    price: '',
    isDefault: false,
    isAvailable: true,
    addsAllergens: [],
  };
}

function optionsInOrder(group: ModifierGroup): ModifierOption[] {
  return [...group.options].sort((a, b) => a.position - b.position);
}

/** A group as the drawer shows it; a new one is optional, single-choice, with one empty option. */
export function groupToForm(group: ModifierGroup | null, currency: Currency): GroupForm {
  if (!group) {
    return { name: localizedToForm(null), minSelect: '0', maxSelect: '1', options: [newOption()] };
  }
  return {
    name: localizedToForm(group.name),
    minSelect: String(group.minSelect),
    maxSelect: String(group.maxSelect),
    options: optionsInOrder(group).map((option) => ({
      optionId: option.id,
      name: localizedToForm(option.name),
      // No extra charge shows as an empty field, as it was most likely entered.
      price: option.priceDeltaMinor === 0 ? '' : moneyInputValue(option.priceDeltaMinor, currency),
      isDefault: option.isDefault,
      isAvailable: option.isAvailable,
      addsAllergens: [...option.addsAllergens],
    })),
  };
}

/** An extra price as typed, in minor units: empty is 0; NaN for text that is not a price. */
function deltaOrNaN(text: string, currency: Currency): number {
  if (text.trim() === '') return 0;
  const parsed = parseMoney(text, currency);
  return parsed.ok ? parsed.minor : Number.NaN;
}

/** A count as typed; NaN for anything but a whole number, which the schema refuses. */
function countOrNaN(text: string): number {
  return parseWholeNumber(text) ?? Number.NaN;
}

/** What the drawer sends, on create and on save alike (a save keeps only what changed). */
export function groupInput(form: GroupForm, currency: Currency): unknown {
  return {
    name: localizedFromForm(form.name) ?? {},
    minSelect: countOrNaN(form.minSelect),
    maxSelect: countOrNaN(form.maxSelect),
    options: form.options.map((option) => ({
      ...(option.optionId ? { id: option.optionId } : {}),
      name: localizedFromForm(option.name) ?? {},
      priceDeltaMinor: deltaOrNaN(option.price, currency),
      isDefault: option.isDefault,
      isAvailable: option.isAvailable,
      addsAllergens: option.addsAllergens,
    })),
  };
}

export type GroupInput = z.output<typeof modifierGroupInputSchema>;

interface FormIssue {
  path: readonly PropertyKey[];
  code: string;
  message: string;
}

/**
 * Why a typed price or count is not one, at the field that holds it, before the schema, which
 * would only say "not a number". An extra price is never below 0 (ADR-038).
 */
export function groupTypingIssues(form: GroupForm, currency: Currency): FormIssue[] {
  const issues: FormIssue[] = [];
  for (const field of ['minSelect', 'maxSelect'] as const) {
    if (parseWholeNumber(form[field]) === null) {
      issues.push({ path: [field], code: 'invalid', message: 'Enter a whole number' });
    }
  }
  form.options.forEach((option, index) => {
    if (option.price.trim() === '') return;
    const parsed = parseMoney(option.price, currency);
    if (!parsed.ok) {
      issues.push({
        path: ['options', String(index), 'price'],
        code: parsed.error,
        message: parsed.error,
      });
    }
  });
  return issues;
}

/**
 * Moves an issue to the field that shows it: "no name" to the name in the default language,
 * extra prices to their text fields, an option the server no longer has to the list.
 */
export function groupPath(path: string, defaultLocale: Locale): string {
  if (path === 'name') return `name.${defaultLocale}`;
  const option = /^options\.(\d+)\.(.+)$/.exec(path);
  if (option) {
    const [, index = '0', rest = ''] = option;
    if (rest === 'priceDeltaMinor') return `options.${index}.price`;
    if (rest === 'name') return `options.${index}.name.${defaultLocale}`;
    if (rest === 'id' || rest === 'isDefault') return 'options';
  }
  return path;
}

/**
 * Checks the group as the API will: the typed numbers first, then the shared schema, then the
 * shared rules (min ≤ max, enough options, defaults, names, prices).
 */
export function groupResolver(
  defaultLocale: Locale,
  currency: Currency,
): Resolver<GroupForm, unknown, GroupInput> {
  return (values, _context, options) => {
    const typing = groupTypingIssues(values, currency);
    const parsed = modifierGroupInputSchema.safeParse(groupInput(values, currency));
    const issues: FormIssue[] = parsed.success
      ? modifierGroupIssues(parsed.data, defaultLocale, currency).map((issue) => ({
          ...issue,
          code: issue.code ?? 'custom',
        }))
      : parsed.error.issues;
    const all = [...typing, ...issues];
    if (parsed.success && all.length === 0) {
      if (options.shouldUseNativeValidation) validateFieldsNatively({}, options);
      return { values: parsed.data, errors: {} };
    }
    return {
      values: {},
      errors: toNestErrors(
        issueErrors(all, (path) => groupPath(path, defaultLocale)),
        options,
      ),
    };
  };
}

/** JSON with object keys sorted, so equal values compare equal whatever their key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : entry,
  );
}

/** The group as the API holds it, in the drawer's input's terms. */
function storedInput(group: ModifierGroup): GroupInput {
  return {
    name: group.name,
    minSelect: group.minSelect,
    maxSelect: group.maxSelect,
    options: optionsInOrder(group).map((option) => ({
      id: option.id,
      name: option.name,
      priceDeltaMinor: option.priceDeltaMinor,
      isDefault: option.isDefault,
      isAvailable: option.isAvailable,
      addsAllergens: option.addsAllergens,
    })),
  };
}

/** Only the fields an edit changed; empty when nothing changed. */
export function groupPatch(group: ModifierGroup, input: GroupInput): Partial<GroupInput> {
  const stored = storedInput(group);
  const patch: Partial<GroupInput> = {};
  if (canonical(input.name) !== canonical(stored.name)) patch.name = input.name;
  if (input.minSelect !== stored.minSelect) patch.minSelect = input.minSelect;
  if (input.maxSelect !== stored.maxSelect) patch.maxSelect = input.maxSelect;
  if (canonical(input.options) !== canonical(stored.options)) patch.options = input.options;
  return patch;
}

/** A new group's body: its options have no IDs yet. */
export function groupCreateBody(input: GroupInput) {
  return {
    ...input,
    options: input.options.map(({ id: _id, ...option }) => option),
  };
}

/** The same allergens, in any order. */
export function sameAllergens(a: readonly AllergenCode[], b: readonly AllergenCode[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((code) => set.has(code));
}

/**
 * Where an option's allergen impact stands in the drawer: `unsaved` while the form changes what
 * it adds (or it is new), so it cannot be confirmed yet; else `confirmed` or `unconfirmed`.
 */
export function optionAllergenState(
  group: ModifierGroup | null,
  form: OptionForm,
): 'unsaved' | 'confirmed' | 'unconfirmed' {
  const stored = group?.options.find((option) => option.id === form.optionId);
  if (!stored || !sameAllergens(stored.addsAllergens, form.addsAllergens)) return 'unsaved';
  return stored.addsAllergensConfirmedAt ? 'confirmed' : 'unconfirmed';
}

/** Options whose allergen impact the owner has not confirmed; the menu page flags them. */
export function unconfirmedOptions(group: ModifierGroup): ModifierOption[] {
  return group.options.filter((option) => option.addsAllergensConfirmedAt === null);
}

/** How a group reads to an owner, as a key of `menu.options.rule` and its values. */
export function groupRule(
  minSelect: number,
  maxSelect: number,
): {
  key: 'optionalOne' | 'optionalUpTo' | 'exactly' | 'between';
  values: { min: number; max: number };
} {
  const values = { min: minSelect, max: maxSelect };
  if (minSelect === 0) return { key: maxSelect === 1 ? 'optionalOne' : 'optionalUpTo', values };
  if (minSelect === maxSelect) return { key: 'exactly', values };
  return { key: 'between', values };
}

/** The live counts as typed, for the drawer's summary line; null while either is not a number. */
export function typedRule(form: Pick<GroupForm, 'minSelect' | 'maxSelect'>) {
  const min = parseWholeNumber(form.minSelect);
  const max = parseWholeNumber(form.maxSelect);
  if (min === null || max === null || max < 1 || min > max) return null;
  return groupRule(min, max);
}

/** An option moved one place up or down in a list; the list as it was at the ends. */
export function moveInList<T>(list: readonly T[], index: number, offset: -1 | 1): T[] {
  const target = index + offset;
  if (target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [moved] = next.splice(index, 1);
  if (moved !== undefined) next.splice(target, 0, moved);
  return next;
}

/**
 * The dishes diners could not order if the group were saved as typed (P4-T09.c, ADR-052): a
 * required group (at least one choice) with fewer options switched on than diners must pick
 * leaves every dish that uses it "Not available today". Only dishes diners can see and that are
 * not switched off themselves count, since the owner already knows those cannot be ordered. A
 * new group is on no dish yet, and a count still being typed warns of nothing. The rule is the
 * diner's own (`unfillableRequiredGroups`), so the console and the menu never disagree.
 */
export function dishesLeftWithoutChoice(
  draft: Pick<MenuDraft, 'items'>,
  groupId: string | null,
  form: Pick<GroupForm, 'minSelect' | 'maxSelect' | 'options'>,
): MenuItem[] {
  if (groupId === null) return [];
  const min = parseWholeNumber(form.minSelect);
  const max = parseWholeNumber(form.maxSelect);
  if (min === null || min < 1) return [];
  const options = form.options.map((option, index) => ({
    id: option.optionId || `new-${String(index)}`,
    delta: 0,
    default: false,
  }));
  const off = new Set(
    form.options.flatMap((option, index) =>
      option.isAvailable ? [] : [option.optionId || `new-${String(index)}`],
    ),
  );
  const dish = {
    price: 0,
    variants: [],
    groups: [{ id: groupId, min, max: max ?? min, options }],
  };
  if (unfillableRequiredGroups(dish, off).length === 0) return [];
  return draft.items.filter(
    (item) => item.isVisible && item.isAvailable && item.modifierGroupIds.includes(groupId),
  );
}
