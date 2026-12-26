import { type OrderingMode } from '@radd/shared';

import { type DishState } from './menu-availability';

/**
 * The dish sheet's bottom button (UX §6.3, ADR-052): which one a diner sees, worked out in one
 * pure function so P4 (ordering) and P7 (the assistant) only switch their part on. Buttons that
 * need a later phase are left out, not greyed out (Phase 3 plan, open question 2). Phase 4 switches
 * ordering on; the seat comes from the table page (`seatStore`, P4-T02.b).
 */

/** Where the diner is: on a restaurant's own link (no table), or at a table, joined or not. */
export type DinerSeat = { kind: 'noTable' } | { kind: 'table'; joined: boolean };

/** The parts of later phases the button depends on. Both are off in Phase 3. */
export interface DishCtaFeatures {
  /** P4: joining a table and adding to the order. */
  ordering: boolean;
  /** P7: the diner AI assistant, which can answer about a dish. */
  assistant: boolean;
}

export const PHASE_3_FEATURES: DishCtaFeatures = { ordering: false, assistant: false };

/**
 * Phase 4 switches ordering on (P4-T02.b): a diner at a table where diners order is offered to
 * join, and once joined to add. The assistant stays off until Phase 7.
 */
export const PHASE_4_FEATURES: DishCtaFeatures = { ordering: true, assistant: false };

export type DishCta =
  /** "Add to my order · $6.50" (joined, and diners order themselves). */
  | { kind: 'add' }
  /** "Join table to order" (at a table, not joined yet). */
  | { kind: 'join' }
  /** "Ask about this dish" (cannot order here; opens the chat with the dish). */
  | { kind: 'ask' }
  /** No button: the price bar alone. */
  | { kind: 'none' };

/** The modes in which a diner adds dishes themselves (GROUP_ORDERING §2). */
const DINERS_ORDER: ReadonlySet<OrderingMode> = new Set(['diner_with_approval', 'diner_direct']);

/** Whether diners add dishes themselves in this mode. */
export function dinersOrder(orderingMode: OrderingMode): boolean {
  return DINERS_ORDER.has(orderingMode);
}

export interface DishCtaInput {
  orderingMode: OrderingMode;
  seat: DinerSeat;
  /** A dish that cannot be ordered now (sold out, or outside its hours) never offers to add. */
  dishState: DishState;
  features: DishCtaFeatures;
}

/**
 * The button for one dish (UX §6.3):
 * - joined at a table where diners order, the dish available: **add**;
 * - at such a table, not joined yet, the dish available: **join**;
 * - anywhere a diner cannot order this dish now (browse-only or staff-entry restaurants, the
 *   restaurant's own link with no table, a dish not available now): **ask**, when the assistant
 *   is on;
 * - otherwise **none**.
 */
export function dishCta({ orderingMode, seat, dishState, features }: DishCtaInput): DishCta {
  const canOrderHere =
    features.ordering &&
    dinersOrder(orderingMode) &&
    seat.kind === 'table' &&
    dishState === 'available';
  if (canOrderHere) return seat.joined ? { kind: 'add' } : { kind: 'join' };
  return features.assistant ? { kind: 'ask' } : { kind: 'none' };
}
