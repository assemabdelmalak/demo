import { describe, expect, it } from 'vitest';

import { CONNECTIVITY_TIMING, type ConnectivityBrowser, ConnectivityMonitor } from './connectivity';

/** A browser the test controls: the network flag, the heartbeat's answer and the timers. */
function fakeBrowser(online = true) {
  const state = { online, answers: true, pings: 0 };
  let timers: { ms: number; callback: () => void; id: number }[] = [];
  let nextId = 0;
  const browser: ConnectivityBrowser = {
    onLine: () => state.online,
    ping: () => {
      state.pings += 1;
      return Promise.resolve(state.answers);
    },
    setTimeout: (callback, ms) => {
      nextId += 1;
      timers.push({ ms, callback, id: nextId });
      return nextId;
    },
    clearTimeout: (handle) => {
      timers = timers.filter((timer) => timer.id !== handle);
    },
  };
  return {
    browser,
    state,
    pending: () => timers.map((timer) => timer.ms),
    fire: () => {
      const due = timers;
      timers = [];
      for (const timer of due) timer.callback();
    },
  };
}

const LIVE_PAGE = { savedAt: null, shownAt: 1 };
const SAVED_PAGE = { savedAt: '2026-12-12T10:00:00.000Z', shownAt: 1 };

describe('ConnectivityMonitor', () => {
  it('starts unknown online and offline with no network', () => {
    expect(new ConnectivityMonitor(fakeBrowser().browser, LIVE_PAGE).current.status).toBe(
      'unknown',
    );
    expect(new ConnectivityMonitor(fakeBrowser(false).browser, LIVE_PAGE).current.status).toBe(
      'offline',
    );
  });

  it('is online once the heartbeat answers', async () => {
    const fake = fakeBrowser();
    const monitor = new ConnectivityMonitor(fake.browser, LIVE_PAGE);
    await monitor.check();
    expect(monitor.current.status).toBe('online');
    expect(fake.pending()).toEqual([]);
  });

  it('is offline when the network goes nowhere, and checks again until it is back', async () => {
    const fake = fakeBrowser();
    fake.state.answers = false;
    const monitor = new ConnectivityMonitor(fake.browser, LIVE_PAGE);
    const changes: string[] = [];
    monitor.subscribe(() => changes.push(monitor.current.status));
    await monitor.check();
    expect(monitor.current.status).toBe('offline');
    expect(fake.pending()).toEqual([CONNECTIVITY_TIMING.offlinePollMs]);

    fake.state.answers = true;
    fake.fire();
    await monitor.check();
    expect(monitor.current.status).toBe('online');
    expect(changes).toEqual(['offline', 'online']);
    expect(fake.pending()).toEqual([]);
  });

  it('does not ask the server when the browser has no network', async () => {
    const fake = fakeBrowser(false);
    const monitor = new ConnectivityMonitor(fake.browser, LIVE_PAGE);
    await monitor.check();
    expect(fake.state.pings).toBe(0);
    expect(monitor.current.status).toBe('offline');
  });

  it('makes one heartbeat for checks asked at once', async () => {
    const fake = fakeBrowser();
    const monitor = new ConnectivityMonitor(fake.browser, LIVE_PAGE);
    await Promise.all([monitor.check(), monitor.check(), monitor.check()]);
    expect(fake.state.pings).toBe(1);
  });

  it('lets a live page refresh until it is known to be offline', async () => {
    const fake = fakeBrowser();
    const monitor = new ConnectivityMonitor(fake.browser, LIVE_PAGE);
    expect(monitor.canRefresh()).toBe(true);
    monitor.wentOffline();
    expect(monitor.canRefresh()).toBe(false);
    expect(monitor.current.status).toBe('offline');
    await monitor.check();
    expect(monitor.canRefresh()).toBe(true);
  });

  it('refreshes a saved copy only once the server has answered, then counts it fresh', async () => {
    const fake = fakeBrowser();
    const monitor = new ConnectivityMonitor(fake.browser, SAVED_PAGE);
    expect(monitor.canRefresh()).toBe(false);
    expect(monitor.needsFreshCopy()).toBe(false);
    await monitor.check();
    expect(monitor.canRefresh()).toBe(true);
    expect(monitor.needsFreshCopy()).toBe(true);
    monitor.markFresh();
    expect(monitor.current.savedAt).toBeNull();
    expect(monitor.needsFreshCopy()).toBe(false);
  });

  it('stops checking once disposed', async () => {
    const fake = fakeBrowser();
    fake.state.answers = false;
    const monitor = new ConnectivityMonitor(fake.browser, LIVE_PAGE);
    await monitor.check();
    monitor.dispose();
    expect(fake.pending()).toEqual([]);
  });
});
