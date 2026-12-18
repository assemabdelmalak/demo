import { useSyncExternalStore } from 'react';

import { type ItemShareInput, type SessionState } from '@radd/shared';
import { type OrderLineRequest, type PricedOrderLine } from '@radd/shared/ordering/order-line';

import { type DraftProblem } from './dish-order';
import { type ShareProblem } from './share-draft';

/**
 * The joined table's order, as the dish sheet reaches it (P4-T05.b). The sheet opens at the dish's
 * own address over the table's page, so it cannot hold the table's live session itself: the
 * table's page (`JoinedTable`, loaded only at a table) puts a handle here while the phone is in,
 * and the sheet adds and edits lines through it, as `seatStore` tells the sheet where the diner
 * sits. Nothing here talks to the API; the handle does, so the sheet's own code stays small.
 */

/** A change the server answered, or why it did not take it. */
export type DraftAnswer = { ok: true } | { ok: false; problem: DraftProblem };

/** A split the server answered, or why it did not take it. */
export type ShareAnswer = { ok: true } | { ok: false; problem: ShareProblem };

export interface TableOrderHandle {
  /** The table as the phone shows it now (with its own changes still on their way). */
  state: SessionState | null;
  /**
   * Adds a line. `key` is the `Idempotency-Key`: the sheet keeps it for a retry of the same
   * request, so a twice-sent add stays one line (E12). `line` is the phone's own pricing.
   */
  add(request: OrderLineRequest, line: PricedOrderLine, key: string): Promise<DraftAnswer>;
  /** Changes one of one's own drafts to `request`, shown at once and undone on a refusal. */
  edit(itemId: string, request: OrderLineRequest, line: PricedOrderLine): Promise<DraftAnswer>;
  /** Takes one of one's own drafts off the order, at once, and back on a refusal. */
  remove(itemId: string): Promise<DraftAnswer>;
  /**
   * Sets who shares one of one's own drafts (P4-T06), at once, and back on a refusal; an empty
   * list stops sharing it.
   */
  share(itemId: string, shares: ItemShareInput[]): Promise<ShareAnswer>;
}

/** What the table's page says after a change, for its live region ("Fattoush added"). */
export interface DraftNotice {
  kind: 'added' | 'saved' | 'removed' | 'shared' | 'unshared';
  /** The dish's name in the reader's language. */
  name: string;
  /** Counts the notices, so the same words twice are announced twice. */
  serial: number;
}

export interface TableOrderView {
  handle: TableOrderHandle | null;
  notice: DraftNotice | null;
}

const EMPTY: TableOrderView = { handle: null, notice: null };

export class TableOrderStore {
  private view: TableOrderView = EMPTY;
  private serial = 0;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (): TableOrderView => this.view;

  /**
   * The table's page is in: the sheet can add through `handle`, which replaces the one before
   * (a new one comes with each change of the table's state). Returns how to take it away; the
   * last notice stays, so a change of handle never swallows "Fattoush added".
   */
  attach(handle: TableOrderHandle): () => void {
    this.put({ ...this.view, handle });
    return () => {
      if (this.view.handle === handle) this.put({ ...this.view, handle: null });
    };
  }

  /** Says what just changed, for the table's page to announce. */
  announce(kind: DraftNotice['kind'], name: string): void {
    this.serial += 1;
    this.put({ ...this.view, notice: { kind, name, serial: this.serial } });
  }

  private put(next: TableOrderView): void {
    this.view = next;
    for (const listener of this.listeners) listener();
  }
}

export const tableOrder = new TableOrderStore();

/** The joined table's order for a client component; the server never has one. */
export function useTableOrder(store: TableOrderStore = tableOrder): TableOrderView {
  return useSyncExternalStore(store.subscribe, store.get, () => EMPTY);
}
