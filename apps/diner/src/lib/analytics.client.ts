'use client';

import {
  ANALYTICS_SENDING,
  ANALYTICS_STORAGE_KEY,
  type AnalyticsStore,
  MenuEventQueue,
  uuidFromBytes,
} from '@/lib/analytics';
import { connectivity } from '@/lib/connectivity.client';

/**
 * The page's one event queue (P3-T07.b, ADR-056): made on first use in the browser, it sends every
 * 10 s and when the page is hidden or left (a beacon outlives the page). Events kept by an
 * earlier visit that could not send them go with the first send.
 */

let queue: MenuEventQueue | null = null;

function localStore(): AnalyticsStore | null {
  try {
    const storage = window.localStorage;
    // Some browsers (private mode) expose it and refuse writes: find out now.
    storage.setItem(`${ANALYTICS_STORAGE_KEY}:check`, '1');
    storage.removeItem(`${ANALYTICS_STORAGE_KEY}:check`);
    return {
      read: () => storage.getItem(ANALYTICS_STORAGE_KEY),
      write: (value) => {
        try {
          if (value === null) storage.removeItem(ANALYTICS_STORAGE_KEY);
          else storage.setItem(ANALYTICS_STORAGE_KEY, value);
        } catch {
          // Storage full: the events of this moment are lost, the menu is not.
        }
      },
    };
  } catch {
    return null;
  }
}

function uuid(): string {
  // `randomUUID` exists only on https and localhost; a phone on plain http gets the bytes.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return uuidFromBytes(crypto.getRandomValues(new Uint8Array(16)));
}

export function menuEvents(apiUrl: string): MenuEventQueue {
  if (queue) return queue;
  const created = new MenuEventQueue(
    {
      now: () => Date.now(),
      uuid,
      store: localStore(),
      // `text/plain` is a simple request: no preflight, and the API reads it as JSON (ADR-056).
      send: (url, body) =>
        typeof navigator.sendBeacon === 'function' &&
        navigator.sendBeacon(url, new Blob([body], { type: 'text/plain;charset=UTF-8' })),
      canSend: () => navigator.onLine && connectivity().current.status !== 'offline',
    },
    `${apiUrl.replace(/\/+$/u, '')}/v1/public/events`,
  );
  queue = created;
  const flush = () => {
    created.flush();
  };
  window.setInterval(flush, ANALYTICS_SENDING.flushMs);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
  return created;
}

/** Whether this page was shown from the phone's saved copy (P3-T06): not a new visit. */
export function shownFromSavedCopy(): boolean {
  return document.documentElement.dataset.savedAt !== undefined;
}
