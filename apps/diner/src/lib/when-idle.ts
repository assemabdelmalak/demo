/**
 * Runs `callback` once the phone is idle (at most `timeout` ms later), so background work never
 * competes with the menu's first paint and first taps. Returns the way to cancel it.
 */
export function whenIdle(callback: () => void, timeout = 3_000): () => void {
  // Safari has no requestIdleCallback.
  if ((window.requestIdleCallback as typeof window.requestIdleCallback | undefined) !== undefined) {
    const handle = window.requestIdleCallback(callback, { timeout });
    return () => {
      window.cancelIdleCallback(handle);
    };
  }
  const handle = window.setTimeout(callback, 1_000);
  return () => {
    window.clearTimeout(handle);
  };
}

/** Runs `callback` when the page has loaded and the phone is then idle. Returns the way to cancel. */
export function afterLoadWhenIdle(callback: () => void, timeout = 3_000): () => void {
  let cancelIdle: (() => void) | undefined;
  const start = () => {
    cancelIdle = whenIdle(callback, timeout);
  };
  if (document.readyState === 'complete') {
    start();
    return () => cancelIdle?.();
  }
  window.addEventListener('load', start, { once: true });
  return () => {
    window.removeEventListener('load', start);
    cancelIdle?.();
  };
}
