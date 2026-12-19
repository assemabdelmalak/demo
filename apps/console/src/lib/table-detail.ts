import { type components } from '@radd/api-client';
import {
  type DishSelection,
  type MenuSnapshotContent,
  partOfLine,
  selectableDish,
  type SelectableDish,
  selectionPrice,
  type SessionItemStatus,
  validateOptionSelection,
  voidPermission,
} from '@radd/shared';
import { type StatusTone } from '@radd/ui';

import { localized } from './floor';

/**
 * A table's detail for staff (P4-T09.b, ADR-064; GROUP_ORDERING §12): the rules the screen reads,
 * pure so they are tested without a browser.
 */

export type TableDetail = components['schemas']['StaffTableDetailDto'];
export type DetailPerson = TableDetail['participants'][number];
export type DetailLine = TableDetail['items'][number];
export type StaffMenu = components['schemas']['StaffMenuDto'];
export type MenuSnapshot = NonNullable<StaffMenu['menu']>;

/** The chip for a line, as the diner's Table sheet shows it; none for a draft taken off. */
const TONES: Record<SessionItemStatus, StatusTone | null> = {
  draft: 'draft',
  pending_approval: 'waiting',
  accepted: 'kitchen',
  preparing: 'kitchen',
  ready: 'ready',
  served: 'served',
  rejected: 'refused',
  voided: 'refused',
  removed: null,
};

export function lineTone(status: SessionItemStatus): StatusTone | null {
  return TONES[status];
}

/** A line still on the order: what staff can move, share or void. */
export function isLive(line: Pick<DetailLine, 'status'>): boolean {
  return line.status !== 'rejected' && line.status !== 'voided' && line.status !== 'removed';
}

/** One person's column: their own lines, the lines others share with them, and their part. */
export interface PersonColumn {
  person: DetailPerson;
  own: DetailLine[];
  /** Someone else's lines this person shares, with their part ("½"). */
  sharedWith: { line: DetailLine; part: string }[];
  /** Their part of every live line, before service and tax (integers, minor units). */
  subtotalMinor: number;
}

/**
 * The table's columns, in join order: everyone at the table now, anyone waiting to be let in,
 * and anyone who left or was removed but still has a line, since what they ordered stays theirs.
 */
export function personColumns(detail: Pick<TableDetail, 'participants' | 'items'>): PersonColumn[] {
  return detail.participants
    .filter(
      (person) =>
        person.status === 'active' ||
        // Someone waiting at a locked table: staff let them in or turn them away here (ADR-059).
        person.status === 'pending_approval' ||
        detail.items.some(
          (line) =>
            line.participantId === person.id ||
            line.shares.some((share) => share.participantId === person.id),
        ),
    )
    .map((person) => {
      const own = detail.items.filter((line) => line.participantId === person.id);
      const sharedWith = detail.items
        .filter((line) => line.participantId !== person.id)
        .flatMap((line) => {
          const part = partOfLine(line, person.id);
          return part ? [{ line, part: part.text }] : [];
        });
      const subtotalMinor = detail.items
        .filter(isLive)
        .reduce((sum, line) => sum + partMinor(line, person.id), 0);
      return { person, own, sharedWith, subtotalMinor };
    });
}

/**
 * A person's part of a line in minor units: the whole line when it is theirs and not shared,
 * their weight's share otherwise, rounded down (the bill of Phase 5 settles the remainders).
 */
export function partMinor(
  line: Pick<DetailLine, 'participantId' | 'shares' | 'lineTotalMinor'>,
  participantId: string,
): number {
  const part = partOfLine(line, participantId);
  if (!part) return 0;
  return Math.floor((line.lineTotalMinor * part.numerator) / part.denominator);
}

/** People a line can move to or be shared with: at the table now. */
export function activePeople(detail: Pick<TableDetail, 'participants'>): DetailPerson[] {
  return detail.participants.filter((person) => person.status === 'active');
}

/** What voiding the line takes from staff, or null when it cannot be voided. */
export function voidNeeds(line: Pick<DetailLine, 'status'>) {
  return voidPermission(line.status);
}

/** Whose name goes on a line staff added for someone (the line view has no staff marker). */
export function personName(detail: Pick<TableDetail, 'participants'>, id: string): string {
  return detail.participants.find((person) => person.id === id)?.displayName ?? '';
}

// ── The dish picker ───────────────────────────────────────────────────────────────────────────

/**
 * The snapshot as the shared option rules read it. The API's generated type widens a few fields
 * (allergen statuses become a plain record) that the rules never read.
 */
function rulesView(menu: MenuSnapshot): Pick<MenuSnapshotContent, 'items' | 'modifierGroups'> {
  return menu as unknown as Pick<MenuSnapshotContent, 'items' | 'modifierGroups'>;
}

export interface PickerDish {
  id: string;
  name: string;
  price: number;
  /** Switched off (86) right now, or a required choice can no longer be met. */
  unavailable: boolean;
}

export interface PickerCategory {
  id: string;
  name: string;
  dishes: PickerDish[];
}

/** The published menu by category, in menu order, filtered by a search on the dish's name. */
export function pickerCategories(
  staffMenu: StaffMenu,
  locale: string,
  search = '',
): PickerCategory[] {
  const menu = staffMenu.menu;
  if (!menu) return [];
  const off = new Set(staffMenu.unavailable.itemIds);
  const offOptions = new Set(staffMenu.unavailable.optionIds);
  const needle = search.trim().toLocaleLowerCase(locale);
  return menu.categories
    .map((category) => ({
      id: category.id,
      name: localized(category.name, locale),
      dishes: category.itemIds.flatMap((itemId) => {
        const item = menu.items[itemId];
        if (!item) return [];
        const name = localized(item.name, locale);
        if (needle && !name.toLocaleLowerCase(locale).includes(needle)) return [];
        const dish = selectableDish(rulesView(menu), itemId);
        const blocked =
          dish !== null &&
          dish.groups.some(
            (group) =>
              group.min > 0 &&
              group.options.filter((option) => !offOptions.has(option.id)).length < group.min,
          );
        return [{ id: itemId, name, price: item.price, unavailable: off.has(itemId) || blocked }];
      }),
    }))
    .filter((category) => category.dishes.length > 0);
}

/** One dish's choices in the picker, with the menu's names. */
export interface PickerChoices {
  dish: SelectableDish;
  variants: { id: string; name: string; price: number }[];
  groups: {
    id: string;
    name: string;
    min: number;
    max: number;
    options: { id: string; name: string; delta: number; unavailable: boolean }[];
  }[];
  removable: { id: string; name: string }[];
}

export function pickerChoices(
  staffMenu: StaffMenu,
  itemId: string,
  locale: string,
): PickerChoices | null {
  const menu = staffMenu.menu;
  if (!menu) return null;
  const dish = selectableDish(rulesView(menu), itemId);
  const item = menu.items[itemId];
  if (!dish || !item) return null;
  const offOptions = new Set(staffMenu.unavailable.optionIds);
  return {
    dish,
    variants: item.variants.map((variant) => ({
      id: variant.id,
      name: localized(variant.name, locale),
      price: variant.price,
    })),
    groups: item.modifierGroupIds.flatMap((groupId) => {
      const group = menu.modifierGroups[groupId];
      if (!group) return [];
      return [
        {
          id: group.id,
          name: localized(group.name, locale),
          min: group.min,
          max: group.max,
          options: group.options.map((option) => ({
            id: option.id,
            name: localized(option.name, locale),
            delta: option.delta,
            unavailable: offOptions.has(option.id),
          })),
        },
      ];
    }),
    removable: item.ingredients
      .filter((ingredient) => ingredient.removable)
      .map((ingredient) => ({ id: ingredient.id, name: localized(ingredient.name, locale) })),
  };
}

/** The line's price for these choices and quantity, and the groups that still need a choice. */
export function pickerCheck(
  staffMenu: StaffMenu,
  choices: PickerChoices,
  selection: DishSelection,
  quantity: number,
): { totalMinor: number; groupsToFix: string[]; ok: boolean } {
  const issues = validateOptionSelection(
    choices.dish,
    selection,
    new Set(staffMenu.unavailable.optionIds),
  );
  const groupsToFix = [
    ...new Set(issues.flatMap((issue) => ('groupId' in issue ? [issue.groupId] : []))),
  ];
  return {
    totalMinor: selectionPrice(choices.dish, selection) * quantity,
    groupsToFix,
    ok: issues.length === 0,
  };
}

/**
 * The events that change a table's detail: this session's, or the menu's availability (a dish
 * switched off changes the picker).
 */
export function concernsSession(type: string, payload: unknown, sessionId: string): boolean {
  if (type === 'menu.availability_changed') return true;
  if (typeof payload !== 'object' || payload === null) return false;
  return (payload as { sessionId?: unknown }).sessionId === sessionId;
}
