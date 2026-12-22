import { describe, expect, it, vi } from 'vitest';

import { type TableOrderHandle, TableOrderStore } from './table-order';

const handle = (): TableOrderHandle => ({
  state: null,
  add: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
  share: vi.fn(),
});

describe('TableOrderStore', () => {
  it('gives the sheet the newest handle, and none once the table’s page is gone', () => {
    const store = new TableOrderStore();
    const heard = vi.fn();
    store.subscribe(heard);
    const first = handle();
    const second = handle();
    const detachFirst = store.attach(first);
    const detachSecond = store.attach(second);
    expect(store.get().handle).toBe(second);
    // An older handle going away leaves the newer one.
    detachFirst();
    expect(store.get().handle).toBe(second);
    detachSecond();
    expect(store.get().handle).toBeNull();
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it('numbers its notices, and keeps the last one when the handle changes', () => {
    const store = new TableOrderStore();
    store.announce('added', 'Fattoush');
    store.announce('added', 'Fattoush');
    expect(store.get().notice).toEqual({ kind: 'added', name: 'Fattoush', serial: 2 });
    store.attach(handle())();
    expect(store.get().notice?.serial).toBe(2);
  });
});
