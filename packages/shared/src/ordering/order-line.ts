import { type OrderingMode, type SessionStatus } from '../enums.js';
import { type LocalizedText } from '../localized-text.js';
import { type AvailabilitySchedule, isWithinSchedule } from '../menu/schedule.js';
import {
  type OptionSelectionIssue,
  requiredChoiceSoldOut,
  type SelectableDish,
  validateOptionSelection,
} from '../menu/selection.js';
import { sumMinor } from '../money/money.js';

/**
 * One rule for an order line (P4-T05.a, ADR-062): what a person may put on the table's order, and
 * what it costs. The API runs it when a line is added or changed (and again when a round is sent,
 * P4-T08.a); the phone runs the same function before it asks, so the two never disagree. Prices
 * come from the published menu the caller passes, never from the phone.
 */

/** The most portions on one line (GROUP_ORDERING §5.1). */
export const MAX_LINE_QUANTITY = 20;
/** The longest note on a line, in characters (code points, as Postgres counts them). */
export const MAX_LINE_NOTE_LENGTH = 140;
/** Adds, edits, removals and moves one person may make in a minute (API §8). */
export const ITEM_MUTATIONS_PER_MINUTE = 60;

/** Why a line cannot go on the order, as the API answers it (ADR-062). */
export const ORDER_LINE_ERROR_CODES = [
  'SESSION_NOT_OPEN',
  'ORDERING_DISABLED',
  'QTY_RANGE',
  'NOTE_TOO_LONG',
  'ITEM_UNAVAILABLE',
  'SCHEDULE_CLOSED',
  'OPTION_RULES',
] as const;
export type OrderLineErrorCode = (typeof ORDER_LINE_ERROR_CODES)[number];

/** Who is adding: a person at the table, or staff for someone (P4-T10). */
export type OrderLineActor = 'diner' | 'staff';

/** What a person asks to put on the order. */
export interface OrderLineRequest {
  menuItemId: string;
  /** The chosen size; null for a dish with no sizes. */
  variantId: string | null;
  quantity: number;
  optionIds: readonly string[];
  removedIngredientIds: readonly string[];
  note: string | null;
}

/**
 * The parts of a published menu (`MenuSnapshotContent`) the rule reads; a whole snapshot fits.
 * Only dishes listed under a category are on the menu.
 */
export interface OrderLineMenu {
  restaurant: { timezone: string };
  categories: readonly {
    id: string;
    schedule: AvailabilitySchedule | null;
    itemIds: readonly string[];
  }[];
  items: Readonly<
    Record<
      string,
      {
        id: string;
        categoryId: string;
        name: LocalizedText;
        price: number;
        variants: readonly { id: string; name: LocalizedText; price: number; default: boolean }[];
        ingredients: readonly { id: string; name: LocalizedText; removable: boolean }[];
        modifierGroupIds: readonly string[];
        schedule: AvailabilitySchedule | null;
      }
    >
  >;
  modifierGroups: Readonly<
    Record<
      string,
      {
        id: string;
        min: number;
        max: number;
        options: readonly { id: string; name: LocalizedText; delta: number; default: boolean }[];
      }
    >
  >;
}

/** The table and the menu as they are now. */
export interface OrderLineContext {
  sessionStatus: SessionStatus;
  /** The session's ordering mode, or `browse_only` once the restaurant turned ordering off. */
  orderingMode: OrderingMode;
  actor: OrderLineActor;
  /** The restaurant's current published menu. */
  menu: OrderLineMenu;
  /** Dishes and options the kitchen switched off ("86") right now. */
  unavailableItemIds: ReadonlySet<string>;
  unavailableOptionIds: ReadonlySet<string>;
  /** When the check runs; schedules are read in the restaurant's timezone. */
  at: Date;
}

/** Everything wrong with the choices, for `OPTION_RULES`: the option rules, then ingredients. */
export type OrderLineIssue =
  | OptionSelectionIssue
  /** An ingredient this dish does not have. */
  | { code: 'unknown_ingredient'; ingredientId: string }
  /** An ingredient the restaurant does not let diners leave out. */
  | { code: 'ingredient_not_removable'; ingredientId: string }
  /** The same ingredient twice. */
  | { code: 'duplicate_ingredient'; ingredientId: string };

/** A chosen option as the line keeps it, with its name in every language. */
export interface OrderLineOption {
  optionId: string;
  groupId: string;
  name: LocalizedText;
  priceDeltaMinor: number;
}

/** A left-out ingredient as the line keeps it, so a later deletion leaves the line readable. */
export interface OrderLineRemovedIngredient {
  ingredientId: string;
  name: LocalizedText;
}

/** A line that may go on the order, priced from the menu (integers, minor units). */
export interface PricedOrderLine {
  menuItemId: string;
  variantId: string | null;
  quantity: number;
  /** In the order the menu shows them, so the same choices always compare equal. */
  optionIds: string[];
  removedIngredientIds: string[];
  /** Trimmed; null when empty. */
  note: string | null;
  /** One portion: the size's price, else the dish's. */
  unitPriceMinor: number;
  /** The chosen options' extra prices for one portion. */
  optionsPriceMinor: number;
  /** (unit + options) × quantity. */
  lineTotalMinor: number;
  name: LocalizedText;
  variantName: LocalizedText | null;
  options: OrderLineOption[];
  removedIngredients: OrderLineRemovedIngredient[];
  /** The dish's category, which may name the kitchen station when the dish does not. */
  categoryId: string;
}

export type OrderLineResult =
  | { ok: true; line: PricedOrderLine }
  | { ok: false; code: OrderLineErrorCode; issues: OrderLineIssue[] };

/** Modes in which a person at the table may add for themselves. */
const DINER_MODES: ReadonlySet<OrderingMode> = new Set(['diner_with_approval', 'diner_direct']);

/** A note as the line keeps it: NFC, trimmed, and null when nothing is left. */
export function normalizeLineNote(note: string | null | undefined): string | null {
  const trimmed = note?.normalize('NFC').trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function fail(code: OrderLineErrorCode, issues: OrderLineIssue[] = []): OrderLineResult {
  return { ok: false, code, issues };
}

/**
 * Checks one line and prices it. The first rule broken decides the code, in this order: the
 * session is `open` (`SESSION_NOT_OPEN`; a table that asked for the bill adds nothing more), the
 * mode lets this actor add (`ORDERING_DISABLED`), quantity 1–20 (`QTY_RANGE`), note ≤ 140
 * (`NOTE_TOO_LONG`), the dish is on the published menu and not switched off, with every required
 * choice still possible (`ITEM_UNAVAILABLE`), its category and the dish are within their hours
 * (`SCHEDULE_CLOSED`), then the size, options and left-out ingredients (`OPTION_RULES`, with every
 * issue found).
 */
export function validateOrderLine(
  context: OrderLineContext,
  request: OrderLineRequest,
): OrderLineResult {
  if (context.sessionStatus !== 'open') return fail('SESSION_NOT_OPEN');
  const modeAllows =
    context.actor === 'staff'
      ? context.orderingMode !== 'browse_only'
      : DINER_MODES.has(context.orderingMode);
  if (!modeAllows) return fail('ORDERING_DISABLED');

  if (
    !Number.isInteger(request.quantity) ||
    request.quantity < 1 ||
    request.quantity > MAX_LINE_QUANTITY
  ) {
    return fail('QTY_RANGE');
  }
  const note = normalizeLineNote(request.note);
  if (note !== null && Array.from(note).length > MAX_LINE_NOTE_LENGTH) return fail('NOTE_TOO_LONG');

  const { menu } = context;
  const item = Object.hasOwn(menu.items, request.menuItemId)
    ? menu.items[request.menuItemId]
    : undefined;
  const category = item ? menu.categories.find((entry) => entry.id === item.categoryId) : undefined;
  if (!item || !category || !category.itemIds.includes(item.id)) return fail('ITEM_UNAVAILABLE');
  // A group the dish names but the menu lacks is left out, as `selectableDish` does.
  const groups = item.modifierGroupIds.flatMap((groupId) => {
    const group = Object.hasOwn(menu.modifierGroups, groupId)
      ? menu.modifierGroups[groupId]
      : undefined;
    return group ? [group] : [];
  });
  const dish: SelectableDish = { price: item.price, variants: item.variants, groups };
  if (
    context.unavailableItemIds.has(item.id) ||
    requiredChoiceSoldOut(dish, context.unavailableOptionIds)
  ) {
    return fail('ITEM_UNAVAILABLE');
  }

  const timeZone = menu.restaurant.timezone;
  if (
    !isWithinSchedule(category.schedule, context.at, timeZone) ||
    !isWithinSchedule(item.schedule, context.at, timeZone)
  ) {
    return fail('SCHEDULE_CLOSED');
  }

  const issues: OrderLineIssue[] = validateOptionSelection(
    dish,
    { variantId: request.variantId, optionIds: request.optionIds },
    context.unavailableOptionIds,
  );
  const ingredients = new Map(item.ingredients.map((ingredient) => [ingredient.id, ingredient]));
  const removed = new Set<string>();
  for (const ingredientId of request.removedIngredientIds) {
    const ingredient = ingredients.get(ingredientId);
    if (!ingredient) issues.push({ code: 'unknown_ingredient', ingredientId });
    else if (removed.has(ingredientId)) issues.push({ code: 'duplicate_ingredient', ingredientId });
    else if (!ingredient.removable) issues.push({ code: 'ingredient_not_removable', ingredientId });
    removed.add(ingredientId);
  }
  if (issues.length > 0) return fail('OPTION_RULES', issues);

  const variant = item.variants.find((entry) => entry.id === request.variantId) ?? null;
  const chosen = new Set(request.optionIds);
  const options = groups.flatMap((group) =>
    group.options
      .filter((option) => chosen.has(option.id))
      .map((option) => ({
        optionId: option.id,
        groupId: group.id,
        name: option.name,
        priceDeltaMinor: option.delta,
      })),
  );
  const removedIngredients = item.ingredients
    .filter((ingredient) => removed.has(ingredient.id))
    .map((ingredient) => ({ ingredientId: ingredient.id, name: ingredient.name }));

  const unitPriceMinor = variant?.price ?? item.price;
  const optionsPriceMinor = sumMinor(options.map((option) => option.priceDeltaMinor));
  const lineTotalMinor = sumMinor(
    Array.from({ length: request.quantity }, () => unitPriceMinor + optionsPriceMinor),
  );
  return {
    ok: true,
    line: {
      menuItemId: item.id,
      variantId: variant?.id ?? null,
      quantity: request.quantity,
      optionIds: options.map((option) => option.optionId),
      removedIngredientIds: removedIngredients.map((ingredient) => ingredient.ingredientId),
      note,
      unitPriceMinor,
      optionsPriceMinor,
      lineTotalMinor,
      name: item.name,
      variantName: variant?.name ?? null,
      options,
      removedIngredients,
      categoryId: item.categoryId,
    },
  };
}
