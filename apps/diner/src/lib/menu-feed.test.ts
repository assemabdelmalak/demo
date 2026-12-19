import { describe, expect, it, vi } from 'vitest';

import { MenuFeedRelay, type MenuFeedSink } from './menu-feed';

function sink() {
  return {
    event: vi.fn<MenuFeedSink['event']>(),
    connection: vi.fn<MenuFeedSink['connection']>(),
    carried: vi.fn<MenuFeedSink['carried']>(),
  } satisfies MenuFeedSink;
}

describe('MenuFeedRelay', () => {
  it('hands the menu’s events to the table’s channel and back', () => {
    const relay = new MenuFeedRelay();
    const menu = sink();
    relay.attach(menu);
    expect(relay.carried).toBe(false);

    const carrier = relay.carry();
    expect(relay.carried).toBe(true);
    expect(menu.carried).toHaveBeenLastCalledWith(true);
    carrier.event('dish.sold_out', { id: 1 });
    carrier.connection(false);
    expect(menu.event).toHaveBeenCalledWith('dish.sold_out', { id: 1 });
    expect(menu.connection).toHaveBeenCalledWith(false);

    carrier.release();
    expect(relay.carried).toBe(false);
    expect(menu.carried).toHaveBeenLastCalledWith(false);
    carrier.event('dish.sold_out', { id: 2 });
    carrier.release();
    expect(menu.event).toHaveBeenCalledTimes(1);
    expect(menu.carried).toHaveBeenCalledTimes(2);
  });

  it('lets a newer carrier replace an older one, which then goes quiet', () => {
    const relay = new MenuFeedRelay();
    const menu = sink();
    relay.attach(menu);
    const older = relay.carry();
    const newer = relay.carry();
    expect(menu.carried).toHaveBeenCalledTimes(1);
    older.event('x', null);
    older.release();
    expect(relay.carried).toBe(true);
    newer.event('y', null);
    expect(menu.event).toHaveBeenCalledTimes(1);
    expect(menu.event).toHaveBeenCalledWith('y', null);
  });

  it('keeps carrying with nobody listening, and stops telling a detached listener', () => {
    const relay = new MenuFeedRelay();
    const carrier = relay.carry();
    expect(() => {
      carrier.event('x', null);
    }).not.toThrow();
    const menu = sink();
    const detach = relay.attach(menu);
    detach();
    carrier.release();
    expect(menu.carried).not.toHaveBeenCalled();
  });
});
