import { type LocalizedText, type MenuSnapshotContent, type SessionItemView } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import {
  MAX_LINE_NOTE_LENGTH,
  MAX_LINE_QUANTITY,
  type OrderLineMenu,
  type OrderLineRequest,
} from '@radd/shared/ordering/order-line';

import { dishState, type MenuAvailability } from './menu-availability';
import { pickText } from './preview';

/**
 * Adding a dish to one's order from the dish sheet (P4-T05.b, ADR-062): the facts the sheet needs
 * to run the same order-line rule as the API (`validateOrderLine`) before it asks, what a draft
 * looks like in the phone's own list, and which drafts the kitchen can no longer make. Pure, for
 * unit tests.
 */

export { MAX_LINE_NOTE_LENGTH, MAX_LINE_QUANTITY };

/**
 * The part of the published menu one dish's line is checked against: the dish, its category and
 * its groups of options. Small enough to travel with the sheet, so the phone never holds the
 * whole menu to check one dish. Null when the dish is not listed on the menu.
 */
export function dishOrderMenu(
  snapshot: Pick<MenuSnapshotContent, 'restaurant' | 'categories' | 'items' | 'modifierGroups'>,
  dishId: string,
): OrderLineMenu | null {
  const item = Object.hasOwn(snapshot.items, dishId) ? snapshot.items[dishId] : undefined;
  if (!item) return null;
  const category = snapshot.categories.find((entry) => entry.id === item.categoryId);
  if (!category?.itemIds.includes(item.id)) return null;
  const modifierGroups: OrderLineMenu['modifierGroups'] = Object.fromEntries(
    item.modifierGroupIds.flatMap((groupId) => {
      const group = Object.hasOwn(snapshot.modifierGroups, groupId)
        ? snapshot.modifierGroups[groupId]
        : undefined;
      return group
        ? [
            [
              groupId,
              {
                id: group.id,
                min: group.min,
                max: group.max,
                options: group.options.map((option) => ({
                  id: option.id,
                  name: option.name,
                  delta: option.delta,
                  default: option.default,
                })),
              },
            ],
          ]
        : [];
    }),
  );
  return {
    restaurant: { timezone: snapshot.restaurant.timezone },
    categories: [{ id: category.id, schedule: category.schedule, itemIds: [item.id] }],
    items: {
      [item.id]: {
        id: item.id,
        categoryId: item.categoryId,
        name: item.name,
        price: item.price,
        variants: item.variants,
        ingredients: item.ingredients.map(({ id, name, removable }) => ({ id, name, removable })),
        modifierGroupIds: item.modifierGroupIds,
        schedule: item.schedule,
      },
    },
    modifierGroups,
  };
}

/** What the dish sheet gets from the server to add the dish to one's order (`loadDish`). */
export interface DishOrderData {
  menu: OrderLineMenu;
  /** This dish, when it cannot be ordered today (switched off, or a required choice run out). */
  unavailableItemIds: string[];
  /** Options switched off now. */
  unavailableOptionIds: string[];
  /** The restaurant's main language, for names missing in the reader's. */
  defaultLocale: Locale;
}

/** An ingredient the diner may ask to leave out ("No onions"), in the reader's language. */
export interface RemovableIngredient {
  id: string;
  name: string;
}

/** Every ingredient of the dish the restaurant lets diners leave out, key or not. */
export function removableIngredients(
  menu: OrderLineMenu,
  dishId: string,
  locale: Locale,
  defaultLocale: Locale,
): RemovableIngredient[] {
  const item = menu.items[dishId];
  if (!item) return [];
  return item.ingredients
    .filter((ingredient) => ingredient.removable)
    .map((ingredient) => ({
      id: ingredient.id,
      name: pickText(ingredient.name, locale, defaultLocale),
    }));
}

/**
 * Dishes the kitchen cannot make for this table right now: switched off, a required choice run
 * out, or outside their hours. A draft of one of them is flagged "No longer available" (GO §5.4).
 */
export function unorderableItemIds(
  snapshot: Pick<MenuSnapshotContent, 'items'>,
  availability: MenuAvailability,
): string[] {
  return Object.keys(snapshot.items).filter((id) => dishState(id, availability) !== 'available');
}

/** What the phone knows the kitchen cannot make now (from the page's live availability). */
export interface Unavailable {
  itemIds: ReadonlySet<string>;
  optionIds: ReadonlySet<string>;
}

/**
 * Whether a draft can still be sent as it is: not when its dish or one of its chosen options was
 * switched off since it was added (GO §5.4, E5). The server's own check at the send (P4-T08.a)
 * decides; this only tells the diner early, so they can change or remove the line.
 */
export function draftUnavailable(
  item: Pick<SessionItemView, 'menuItemId' | 'optionIds' | 'flags'>,
  unavailable: Unavailable,
): boolean {
  return (
    item.flags.includes('unavailable') ||
    unavailable.itemIds.has(item.menuItemId) ||
    item.optionIds.some((id) => unavailable.optionIds.has(id))
  );
}

/** One's own drafts, in the order they were added (the state's order). */
export function myDrafts(
  state: { me: { participantId: string }; items: readonly SessionItemView[] } | null,
): SessionItemView[] {
  if (!state) return [];
  return state.items.filter(
    (item) => item.participantId === state.me.participantId && item.status === 'draft',
  );
}

/**
 * The words under a draft's name: its size, its options, what is left out and the note, in that
 * order ("Large · Chicken · No onions · Dressing on the side"). `without` makes "No onions".
 */
export function draftDetails(
  item: Pick<SessionItemView, 'variantName' | 'optionsSnapshot' | 'removedIngredients' | 'note'>,
  locale: Locale,
  defaultLocale: Locale,
  without: (name: string) => string,
): string[] {
  const text = (value: LocalizedText) => pickText(value, locale, defaultLocale);
  return [
    ...(item.variantName ? [text(item.variantName)] : []),
    ...item.optionsSnapshot.map((option) => text(option.name)),
    ...item.removedIngredients.map((ingredient) => without(text(ingredient.name))),
    ...(item.note ? [item.note] : []),
  ];
}

/** The line as the sheet asks for it, from what the diner chose. */
export interface DishOrderChoice {
  variantId: string | null;
  optionIds: readonly string[];
  quantity: number;
  removedIngredientIds: readonly string[];
  note: string;
}

export function orderRequest(dishId: string, choice: DishOrderChoice): OrderLineRequest {
  return {
    menuItemId: dishId,
    variantId: choice.variantId,
    quantity: choice.quantity,
    optionIds: [...choice.optionIds],
    removedIngredientIds: [...choice.removedIngredientIds],
    note: choice.note,
  };
}

/** A draft as the sheet starts from it when the diner edits it. */
export function choiceFromDraft(
  item: Pick<
    SessionItemView,
    'variantId' | 'optionIds' | 'quantity' | 'removedIngredientIds' | 'note'
  >,
): DishOrderChoice {
  return {
    variantId: item.variantId,
    optionIds: item.optionIds,
    quantity: item.quantity,
    removedIngredientIds: item.removedIngredientIds,
    note: item.note ?? '',
  };
}

/** The quantity stepper's next value, kept within 1–20. */
export function stepQuantity(quantity: number, step: 1 | -1): number {
  return Math.min(MAX_LINE_QUANTITY, Math.max(1, quantity + step));
}

/** Characters in a note as the rule counts them (code points, after trimming). */
export function noteLength(note: string): number {
  return Array.from(note.normalize('NFC').trim()).length;
}

/**
 * Why a line could not be added or changed, as the sheet says it. The order-line codes
 * (ADR-062), then the route's own: someone else's line, a line already sent or gone, too many
 * changes, and anything else (no connection, a server error).
 */
export const DRAFT_PROBLEMS = [
  'SESSION_NOT_OPEN',
  'ORDERING_DISABLED',
  'QTY_RANGE',
  'NOTE_TOO_LONG',
  'ITEM_UNAVAILABLE',
  'SCHEDULE_CLOSED',
  'OPTION_RULES',
  'ITEM_NOT_DRAFT',
  'RATE_LIMITED',
  'NOT_AT_TABLE',
  'FAILED',
] as const;
export type DraftProblem = (typeof DRAFT_PROBLEMS)[number];

const KNOWN: ReadonlySet<string> = new Set(DRAFT_PROBLEMS);

/**
 * An answer's problem code as the sheet names it. A line that is gone or not this person's
 * (`404`, `NOT_ITEM_OWNER`) reads as already sent or gone; a phone no longer let in reads
 * `NOT_AT_TABLE`.
 */
export function draftProblem(status: number, code: string | null): DraftProblem {
  if (code && KNOWN.has(code)) return code as DraftProblem;
  if (code === 'NOT_ITEM_OWNER' || status === 404) return 'ITEM_NOT_DRAFT';
  if (status === 401 || status === 403 || status === 410) return 'NOT_AT_TABLE';
  if (status === 429) return 'RATE_LIMITED';
  return 'FAILED';
}
