import { useSyncExternalStore } from 'react';

import { type DinerCallType, type SessionWaiterCallView } from '@radd/shared';

/**
 * What the phone shows of its own waiter calls (P4-T11, ADR-065), shared by the header's
 * **Call staff** button, the call sheet, the Table sheet and the dish sheet's allergen footer.
 * One store per page load, like the seat (`seat.ts`): the header's button sits on the table's
 * page, which stays mounted under a dish sheet, so a dish sheet asks it to call through here.
 *
 * - `calls`: this phone's calls staff have not marked done, as the live table, a read of the
 *   table or the call's own answer last showed them.
 * - `open()` asks for the call sheet; `request(type)` asks for one call at once (the allergen
 *   footer's allergy help) and opens the sheet to show it.
 */
export interface CallsView {
  calls: readonly SessionWaiterCallView[];
  /** Bumped each time something asks for the sheet; the header's host opens it on each new one. */
  asks: number;
  /** A call asked for with the sheet (allergy help from a dish), until the sheet makes it. */
  requested: DinerCallType | null;
}

const EMPTY: CallsView = { calls: [], asks: 0, requested: null };

function sameCalls(a: readonly SessionWaiterCallView[], b: readonly SessionWaiterCallView[]) {
  return (
    a.length === b.length &&
    a.every((call, index) => call.id === b[index]?.id && call.status === b[index].status)
  );
}

/** Calls staff still have to deal with: waiting, or someone is on the way. */
export function openCalls(calls: readonly SessionWaiterCallView[]): SessionWaiterCallView[] {
  return calls.filter((call) => call.status === 'open' || call.status === 'acknowledged');
}

/** The most urgent word for the header's button: someone is on the way, else a call waits. */
export function callsHeadline(calls: readonly SessionWaiterCallView[]): 'onTheWay' | 'sent' | null {
  const open = openCalls(calls);
  if (open.some((call) => call.status === 'acknowledged')) return 'onTheWay';
  return open.length > 0 ? 'sent' : null;
}

export class CallStore {
  private view: CallsView = EMPTY;
  private openBill: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (): CallsView => this.view;

  /** This phone's calls as last read: only the ones still waiting are kept. */
  set(calls: readonly SessionWaiterCallView[]): void {
    const open = openCalls(calls);
    if (sameCalls(open, this.view.calls)) return;
    this.put({ ...this.view, calls: open });
  }

  /** One call's newer state (its own answer, or staff's "On my way" heard live). */
  upsert(call: SessionWaiterCallView): void {
    const others = this.view.calls.filter((each) => each.id !== call.id);
    this.set([...others, call].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)));
  }

  open(): void {
    this.put({ ...this.view, asks: this.view.asks + 1 });
  }

  request(type: DinerCallType): void {
    this.put({ ...this.view, asks: this.view.asks + 1, requested: type });
  }

  /** The sheet took the requested call on. */
  takeRequest(): DinerCallType | null {
    const type = this.view.requested;
    if (type) this.put({ ...this.view, requested: null });
    return type;
  }

  /**
   * The phone is at a table that orders: its Table sheet can open the bill, where asking for it is
   * said and done properly (P5-T02.b, ADR-070). Returns how to take the offer back.
   */
  offerBill(open: () => void): () => void {
    this.openBill = open;
    return () => {
      if (this.openBill === open) this.openBill = null;
    };
  }

  /** Opens the table's bill; false where the phone is at no table, and the call goes to staff. */
  showBill(): boolean {
    this.openBill?.();
    return this.openBill !== null;
  }

  /** The table's page went away. */
  clear(): void {
    this.put(EMPTY);
  }

  private put(next: CallsView): void {
    this.view = next;
    for (const listener of this.listeners) listener();
  }
}

export const callStore = new CallStore();

export function useCalls(store: CallStore = callStore): CallsView {
  return useSyncExternalStore(store.subscribe, store.get, () => EMPTY);
}
