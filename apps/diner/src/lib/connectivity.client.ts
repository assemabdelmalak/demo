'use client';

import { useSyncExternalStore } from 'react';

import { type ConnectivityState, ConnectivityMonitor } from '@/lib/connectivity';
import { isSavedAt } from '@/lib/saved-menus';

/**
 * The page's one connectivity monitor (P3-T06): made on first use in the browser, wired to the
 * browser's network events, and mirrored on `<html data-offline>` so CSS can show the saved-menu
 * line under every allergen section without each one listening.
 */

let monitor: ConnectivityMonitor | null = null;

async function ping(timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch('/healthz', { cache: 'no-store', signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function mirror(state: ConnectivityState): void {
  const html = document.documentElement;
  if (state.status === 'offline') html.dataset.offline = '';
  else delete html.dataset.offline;
  if (state.savedAt === null) delete html.dataset.savedAt;
}

export function connectivity(): ConnectivityMonitor {
  if (monitor) return monitor;
  const savedAt = document.documentElement.dataset.savedAt ?? null;
  const created = new ConnectivityMonitor(
    {
      onLine: () => navigator.onLine,
      ping,
      setTimeout: (callback, ms) => window.setTimeout(callback, ms),
      clearTimeout: (handle) => {
        window.clearTimeout(handle as number);
      },
    },
    { savedAt: isSavedAt(savedAt) ? savedAt : null, shownAt: Date.now() },
  );
  monitor = created;
  created.subscribe(() => {
    mirror(created.current);
  });
  mirror(created.current);
  window.addEventListener('offline', () => {
    created.wentOffline();
  });
  window.addEventListener('online', () => {
    void created.check();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void created.check();
  });
  void created.check();
  return created;
}

const SERVER_STATE: ConnectivityState = { status: 'unknown', savedAt: null, shownAt: 0 };

/** The connectivity state, for the banner. Online on the server and until the page hydrates. */
export function useConnectivity(): ConnectivityState {
  return useSyncExternalStore(
    (listener) => connectivity().subscribe(listener),
    () => connectivity().current,
    () => SERVER_STATE,
  );
}
