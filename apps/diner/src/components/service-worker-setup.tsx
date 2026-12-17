'use client';

import { useEffect } from 'react';

/**
 * Registers the service worker that keeps menus on the phone for when it is offline (P3-T06,
 * ADR-055), in production builds only: in development it would serve old pages while the code
 * changes. `updateViaCache: 'none'` makes the browser check for a new worker on every visit.
 *
 * The menu can be added to the home screen from the browser's menu, but never asks to be (UX
 * §6.1): the browser's own install prompt is turned down. Renders nothing.
 */
export function ServiceWorkerSetup() {
  useEffect(() => {
    const noPrompt = (event: Event) => {
      event.preventDefault();
    };
    window.addEventListener('beforeinstallprompt', noPrompt);
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => undefined);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', noPrompt);
    };
  }, []);
  return null;
}
