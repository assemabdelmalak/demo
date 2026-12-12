'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { type DinerSocket } from '@radd/api-client';
import { useApiClient } from '@radd/api-client/react';

import { LIVE_MENU_TIMING, LiveMenuRefresher } from '@/lib/live-menu';

/** On `<html>`, for browser tests: whether the live connection is open. */
const markLive = (state: 'connected' | 'disconnected' | null) => {
  if (state) document.documentElement.dataset.live = state;
  else delete document.documentElement.dataset.live;
};

const clock = {
  now: () => Date.now(),
  setTimeout: (callback: () => void, ms: number): unknown => window.setTimeout(callback, ms),
  clearTimeout: (handle: unknown) => {
    window.clearTimeout(handle as number);
  },
};

/**
 * Keeps the open menu and dish sheet current (P3-T09, ADR-053): sold-out dishes, the exchange
 * rate and a newly published version reach the phone within seconds. Renders nothing.
 *
 * After the page is interactive it registers the phone's anonymous device (`rm_dev`, once per
 * page) and opens the `/diner` socket for the restaurant's public room. The socket client is
 * loaded only then, so it is not part of the page's first JavaScript. Every event, reconnection
 * or return to the page re-renders the page on the server (`LiveMenuRefresher`). Without a live
 * connection the page re-reads itself every 15 s while it is visible.
 */
export function LiveMenu({ restaurantId, apiUrl }: { restaurantId: string; apiUrl: string }) {
  const router = useRouter();
  const api = useApiClient();

  useEffect(() => {
    let disposed = false;
    let socket: DinerSocket | undefined;
    let fallback: number | undefined;
    const refresher = new LiveMenuRefresher(() => {
      router.refresh();
    }, clock);

    const startFallback = () => {
      fallback ??= window.setInterval(() => {
        refresher.tick();
      }, LIVE_MENU_TIMING.fallbackMs);
    };
    const stopFallback = () => {
      if (fallback !== undefined) window.clearInterval(fallback);
      fallback = undefined;
    };
    const onVisibility = () => {
      refresher.visibility(document.visibilityState === 'visible');
    };

    const registerDevice = async () => {
      try {
        await api.POST('/v1/public/devices', {});
      } catch {
        // Offline or the API is down: the handshake refuses, and the fallback timer takes over.
      }
    };

    const open = async () => {
      await registerDevice();
      const { createDinerSocket } = await import('@radd/api-client');
      if (disposed) return;
      const live = createDinerSocket(apiUrl, { auth: { restaurantId } });
      socket = live;
      let retriedDevice = false;
      live.on('connect', () => {
        markLive('connected');
        stopFallback();
        refresher.connected();
      });
      live.on('disconnect', () => {
        markLive('disconnected');
        startFallback();
      });
      live.on('connect_error', (error: Error & { data?: { code?: string } }) => {
        markLive('disconnected');
        startFallback();
        // A refusal is final for this socket; a lost device cookie is worth one more try.
        if (!live.active && error.data?.code === 'DEVICE_REQUIRED' && !retriedDevice) {
          retriedDevice = true;
          void registerDevice().then(() => {
            if (!disposed) live.connect();
          });
        }
      });
      live.onAny((type: string, envelope: unknown) => {
        refresher.event(type, envelope);
      });
      live.connect();
    };

    const start = () => {
      if (socket || disposed) return;
      void open();
    };
    const onOnline = () => {
      start();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    // Offline (airplane mode, P3-T06) there is nothing to connect to; the `online` event starts it.
    if (navigator.onLine) start();
    else startFallback();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      stopFallback();
      refresher.dispose();
      socket?.disconnect();
      markLive(null);
    };
  }, [api, apiUrl, restaurantId, router]);

  return null;
}
