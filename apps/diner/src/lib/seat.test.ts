import { describe, expect, it, vi } from 'vitest';

import { SeatStore } from './seat';

describe('SeatStore', () => {
  it('starts with no table, and tells listeners only when the seat really changes', () => {
    const store = new SeatStore();
    const heard = vi.fn();
    store.subscribe(heard);
    expect(store.get()).toEqual({ seat: { kind: 'noTable' }, orderingMode: null });

    store.sit('diner_with_approval', false);
    expect(store.get()).toEqual({
      seat: { kind: 'table', joined: false },
      orderingMode: 'diner_with_approval',
    });
    store.sit('diner_with_approval', false);
    expect(heard).toHaveBeenCalledTimes(1);

    store.sit('diner_with_approval', true);
    store.sit('diner_direct', true);
    expect(heard).toHaveBeenCalledTimes(3);
    const before = store.get();
    store.sit('diner_direct', true);
    expect(store.get()).toBe(before);

    store.clear();
    expect(store.get().seat).toEqual({ kind: 'noTable' });
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it('counts the dish sheet’s asks to join', () => {
    const store = new SeatStore();
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    store.askToJoin();
    store.askToJoin();
    expect(store.asks()).toBe(2);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    store.askToJoin();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
