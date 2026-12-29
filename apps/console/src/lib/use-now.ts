'use client';

import { useSyncExternalStore } from 'react';

/** How often the timers move; a minute is the smallest step they show. */
const TICK_MS = 15_000;

function subscribe(onTick: () => void): () => void {
  const timer = window.setInterval(onTick, TICK_MS);
  return () => {
    window.clearInterval(timer);
  };
}

/** The start of the tick `at` falls in, so that reading the clock twice in a render agrees. */
export function tickOf(at: number): number {
  return Math.floor(at / TICK_MS) * TICK_MS;
}
const browserClock = () => tickOf(Date.now());

/**
 * The time for "seated for 12 min" and the like, moving every 15 seconds. The page's first HTML
 * and React's first pass in the browser both use `renderedAt`, the server's clock when it made
 * the page: reading each one's own clock gave two different texts whenever a minute turned
 * between them (React error #418). The browser's clock takes over right after.
 */
export function useNow(renderedAt: number): number {
  return useSyncExternalStore(subscribe, browserClock, () => renderedAt);
}
