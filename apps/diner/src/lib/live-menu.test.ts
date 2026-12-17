import { describe, expect, it } from 'vitest';

import { LIVE_MENU_TIMING, type LiveMenuClock, LiveMenuRefresher } from './live-menu';

/** A clock the test moves by hand. */
function fakeClock() {
  let now = 1_000_000;
  let timers: { at: number; callback: () => void; id: number }[] = [];
  let nextId = 0;
  const clock: LiveMenuClock = {
    now: () => now,
    setTimeout: (callback, ms) => {
      nextId += 1;
      timers.push({ at: now + ms, callback, id: nextId });
      return nextId;
    },
    clearTimeout: (handle) => {
      timers = timers.filter((timer) => timer.id !== handle);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    const due = timers.filter((timer) => timer.at <= now);
    timers = timers.filter((timer) => timer.at > now);
    for (const timer of due) timer.callback();
  };
  return { clock, advance };
}

function setup(renderedAgo = 0) {
  const { clock, advance } = fakeClock();
  let refreshes = 0;
  const refresher = new LiveMenuRefresher(
    () => {
      refreshes += 1;
    },
    clock,
    clock.now() - renderedAgo,
  );
  return { refresher, advance, refreshes: () => refreshes };
}

const envelope = (eventId: string) => ({ eventId, type: 'x', payload: {} });

describe('LiveMenuRefresher (P3-T09)', () => {
  it('re-renders the page shortly after an 86, a new rate or a publish', () => {
    for (const type of [
      'menu.availability_changed',
      'restaurant.settings_changed',
      'menu.published',
    ]) {
      const t = setup();
      expect(t.refresher.event(type, envelope('1'))).toBe(true);
      expect(t.refreshes()).toBe(0);
      t.advance(LIVE_MENU_TIMING.debounceMs);
      expect(t.refreshes()).toBe(1);
    }
  });

  it('keeps the refresh well inside the two seconds of the demo', () => {
    expect(LIVE_MENU_TIMING.debounceMs).toBeLessThanOrEqual(500);
  });

  it('ignores events that do not change the menu', () => {
    const t = setup();
    expect(t.refresher.event('session.updated', envelope('1'))).toBe(false);
    t.advance(1_000);
    expect(t.refreshes()).toBe(0);
  });

  it('makes one refresh of a burst, and drops an event delivered twice', () => {
    const t = setup();
    t.refresher.event('menu.availability_changed', envelope('1'));
    t.refresher.event('menu.availability_changed', envelope('2'));
    t.refresher.event('menu.published', envelope('3'));
    t.advance(LIVE_MENU_TIMING.debounceMs);
    expect(t.refreshes()).toBe(1);
    expect(t.refresher.event('menu.availability_changed', envelope('2'))).toBe(false);
    t.advance(1_000);
    expect(t.refreshes()).toBe(1);
    t.refresher.event('menu.availability_changed', envelope('4'));
    t.advance(LIVE_MENU_TIMING.debounceMs);
    expect(t.refreshes()).toBe(2);
  });

  it('re-reads on a reconnection, and on a first connection only when it came late', () => {
    const quick = setup(1_000);
    quick.refresher.connected();
    quick.advance(1_000);
    expect(quick.refreshes()).toBe(0);
    quick.refresher.connected();
    quick.advance(1_000);
    expect(quick.refreshes()).toBe(1);

    const late = setup(LIVE_MENU_TIMING.lateConnectMs);
    late.refresher.connected();
    late.advance(1_000);
    expect(late.refreshes()).toBe(1);
  });

  it('re-reads when the page comes back after a while, not after a glance away', () => {
    const t = setup();
    t.refresher.visibility(false);
    t.advance(1_000);
    t.refresher.visibility(true);
    t.advance(1_000);
    expect(t.refreshes()).toBe(0);

    t.refresher.visibility(false);
    t.advance(LIVE_MENU_TIMING.staleAfterHiddenMs);
    t.refresher.visibility(true);
    t.advance(1_000);
    expect(t.refreshes()).toBe(1);
    // Shown without having been hidden (the first visibility event): nothing to catch up on.
    t.refresher.visibility(true);
    t.advance(1_000);
    expect(t.refreshes()).toBe(1);
  });

  it('re-reads on the fallback timer only while the page is visible', () => {
    const t = setup();
    t.refresher.tick();
    t.advance(1_000);
    expect(t.refreshes()).toBe(1);
    t.refresher.visibility(false);
    t.refresher.tick();
    t.advance(1_000);
    expect(t.refreshes()).toBe(1);
  });

  it('refreshes nothing once disposed', () => {
    const t = setup();
    t.refresher.event('menu.published', envelope('1'));
    t.refresher.dispose();
    t.advance(1_000);
    expect(t.refreshes()).toBe(0);
  });
});
