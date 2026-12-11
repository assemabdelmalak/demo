'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';

import {
  forgetDevice,
  parseRememberedDevice,
  REMEMBERED_DEVICE_KEY,
  rememberDevice,
  type RememberedDevice,
} from '@/lib/team';

/** Fired in this tab when the page changes what it remembers (`storage` only reaches other tabs). */
const CHANGED = 'radd:remembered-device';

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === REMEMBERED_DEVICE_KEY) onChange();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGED, onChange);
  };
}

function snapshot(): string | null {
  try {
    return window.localStorage.getItem(REMEMBERED_DEVICE_KEY);
  } catch {
    return null;
  }
}

/**
 * The tablet this browser was registered as, read after the page is in the browser (the server
 * knows nothing of it), with ways to remember or forget one that every reader sees at once.
 */
export function useRememberedDevice(): {
  device: RememberedDevice | null;
  remember: (device: RememberedDevice) => void;
  forget: () => void;
} {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  const device = useMemo(() => parseRememberedDevice(raw), [raw]);
  const remember = useCallback((next: RememberedDevice) => {
    rememberDevice(next);
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  const forget = useCallback(() => {
    forgetDevice();
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return { device, remember, forget };
}
