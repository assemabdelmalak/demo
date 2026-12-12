'use client';

import { useEffect } from 'react';

import { connectivity } from '@/lib/connectivity.client';
import { SAVE_MENU_MESSAGE, type SaveMenuRequest } from '@/lib/saved-menus';

/**
 * On `<html>`, for browser tests: the service worker finished saving this menu, every page
 * (`ready`) or with some it could not fetch (`partial`).
 */
const markSaved = (failed: number) => {
  document.documentElement.dataset.savedMenu = failed === 0 ? 'ready' : 'partial';
};

/** Waits until the phone is idle, so saving never competes with the menu's first paint. */
function whenIdle(callback: () => void): () => void {
  // Safari has no requestIdleCallback.
  if ((window.requestIdleCallback as typeof window.requestIdleCallback | undefined) !== undefined) {
    const handle = window.requestIdleCallback(callback, { timeout: 3_000 });
    return () => {
      window.cancelIdleCallback(handle);
    };
  }
  const handle = window.setTimeout(callback, 1_000);
  return () => {
    window.clearTimeout(handle);
  };
}

/**
 * Asks the service worker to save this menu on the phone (P3-T06, ADR-055): the menu page itself,
 * every dish page, the category pages of a one-at-a-time menu and the two notices its footer
 * links to. The service worker fetches them in the background, two at a time, and keeps only the
 * current version: a newer one replaces what was saved (`planSave`). Renders nothing.
 *
 * Not on a saved copy or offline: what the phone would save is what it already has.
 */
export function SaveForOffline({ request }: { request: Omit<SaveMenuRequest, 'type'> }) {
  const { restaurantId, name, version, menuUrl } = request;
  const urls = request.urls.join('\n');

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let cancelIdle: (() => void) | undefined;
    let disposed = false;
    void navigator.serviceWorker.ready.then((registration) => {
      if (disposed) return;
      cancelIdle = whenIdle(() => {
        const worker = registration.active;
        const state = connectivity().current;
        if (!worker || state.savedAt !== null || state.status === 'offline') return;
        const channel = new MessageChannel();
        channel.port1.onmessage = (event: MessageEvent<{ type?: string; failed?: number }>) => {
          if (event.data.type === 'radd:saved') markSaved(event.data.failed ?? 0);
          channel.port1.close();
        };
        const message: SaveMenuRequest = {
          type: SAVE_MENU_MESSAGE,
          restaurantId,
          name,
          version,
          menuUrl,
          urls: urls.split('\n'),
        };
        worker.postMessage(message, [channel.port2]);
      });
    });
    return () => {
      disposed = true;
      cancelIdle?.();
    };
  }, [restaurantId, name, version, menuUrl, urls]);

  return null;
}
