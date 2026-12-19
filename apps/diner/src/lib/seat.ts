import { useSyncExternalStore } from 'react';

import { type OrderingMode } from '@radd/shared';

import { type DinerSeat } from './dish-cta';

/**
 * The seat, and the table's ordering mode when there is a table: the live session's mode, which
 * can differ from the published menu's (a mode change applies to new sessions only, GO §2).
 */
export interface SeatView {
  seat: DinerSeat;
  orderingMode: OrderingMode | null;
}

const NO_TABLE: SeatView = { seat: { kind: 'noTable' }, orderingMode: null };

function sameSeat(a: SeatView, b: SeatView): boolean {
  if (a.orderingMode !== b.orderingMode || a.seat.kind !== b.seat.kind) return false;
  return a.seat.kind === 'noTable' || (b.seat.kind === 'table' && a.seat.joined === b.seat.joined);
}

/**
 * Where the diner sits now, for the dish sheet's bottom button (UX §6.3, P4-T02.b). The dish
 * sheet opens at the dish's own address (`/r/{slug}/d/{id}`), which names no table, while the
 * table page stays mounted underneath; so the table page says here whether the phone is at a
 * table and joined, and the sheet reads it. One store per page load, kept across the app's own
 * navigations; a dish page loaded on its own sees no table.
 *
 * The dish sheet's "Join table to order" asks the table page to open its join sheet through
 * `askToJoin`, since the sheet itself cannot (the join belongs to the table's page).
 */
export class SeatStore {
  private seat: SeatView = NO_TABLE;
  private joinAsks = 0;
  private callJoins = 0;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (): SeatView => this.seat;

  /** How many times a dish sheet asked to join; the table page opens its sheet on each new one. */
  asks = (): number => this.joinAsks;

  /** The phone sits at a table with this mode, joined or not. */
  sit(orderingMode: OrderingMode, joined: boolean): void {
    this.put({ seat: { kind: 'table', joined }, orderingMode });
  }

  /** The table page went away (the diner left it): no table any more. */
  clear(): void {
    this.put(NO_TABLE);
  }

  askToJoin(): void {
    this.joinAsks += 1;
    this.emit();
  }

  /**
   * How many times a waiter call joined this phone silently as "Guest" (P4-T11, ADR-065): the
   * table page then shows the phone at the table, as if it had joined.
   */
  joinsByCall = (): number => this.callJoins;

  joinedByCall(): void {
    this.callJoins += 1;
    this.emit();
  }

  private put(next: SeatView): void {
    if (sameSeat(this.seat, next)) return;
    this.seat = next;
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export const seatStore = new SeatStore();

/** The diner's seat, for a client component; the server always renders "no table". */
export function useSeat(store: SeatStore = seatStore): SeatView {
  return useSyncExternalStore(store.subscribe, store.get, () => NO_TABLE);
}
