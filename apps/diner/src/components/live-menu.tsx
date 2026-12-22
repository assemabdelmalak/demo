'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { type DinerSocket } from '@radd/api-client';

import { connectivity } from '@/lib/connectivity.client';
import { LIVE_MENU_TIMING, LiveMenuRefresher } from '@/lib/live-menu';
import { menuFeed } from '@/lib/menu-feed';

/** On `<html>`, for browser tests: whether the live connection is open. */
const markLive = (state: 'connected' | 'disconnected' | null) => {
  if (state) document.documentElement.dataset.live = state;
  else delete document.documentElement.dataset.live;
};

/** The API and socket clients, fetched after the page is interactive (P3-T08). */
const loadApiClient = () => import('@radd/api-client');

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
 * page) and opens the `/diner` socket for the restaurant's public room. The API and socket clients
 * are loaded only then, so neither is part of the page's first JavaScript (P3-T08). Every event, reconnection
 * or return to the page re-renders the page on the server (`LiveMenuRefresher`). Without a live
 * connection the page re-reads itself every 15 s while it is visible.
 *
 * Offline (P3-T06) it never re-reads: Next would load the address as a whole page. A page shown
 * from the phone's saved copy is re-read as soon as the connectivity check finds the server, and
 * so is any page when the phone comes back online.
 *
 * At a table, once the phone joined, its participant socket carries these events instead
 * (`menuFeed`, P4-T02.b): this closes its own socket and takes the events from there, and opens
 * its own again when the table's channel ends.
 */
export function LiveMenu({ restaurantId, apiUrl }: { restaurantId: string; apiUrl: string }) {
  const router = useRouter();

  useEffect(() => {
    let disposed = false;
    let socket: DinerSocket | undefined;
    let fallback: number | undefined;
    const network = connectivity();
    const refresher = new LiveMenuRefresher(
      () => {
        if (!network.canRefresh()) return;
        router.refresh();
        network.markFresh();
      },
      clock,
      // A saved copy is old from the start: the first connection re-reads it.
      network.current.savedAt === null ? clock.now() : 0,
    );
    let lastStatus = network.current.status;
    const stopWatching = network.subscribe(() => {
      const { status } = network.current;
      const back = lastStatus === 'offline' && status === 'online';
      lastStatus = status;
      if (back || network.needsFreshCopy()) refresher.tick();
    });
    if (network.needsFreshCopy()) refresher.tick();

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

    let client: ReturnType<typeof loadApiClient> | undefined;
    const loadClient = () => (client ??= loadApiClient());
    const registerDevice = async () => {
      try {
        const { createApiClient } = await loadClient();
        await createApiClient({ baseUrl: apiUrl }).POST('/v1/public/devices', {});
      } catch {
        // Offline or the API is down: the handshake refuses, and the fallback timer takes over.
      }
    };

    const open = async () => {
      await registerDevice();
      const { createDinerSocket } = await loadClient();
      if (disposed || menuFeed.carried || socket) return;
      const live = createDinerSocket(apiUrl, { auth: { restaurantId } });
      socket = live;
      let retriedDevice = false;
      live.on('connect', () => {
        markLive('connected');
        stopFallback();
        refresher.connected();
      });
      live.on('disconnect', () => {
        // Closed because the table's channel took over: that channel says how the line stands.
        if (menuFeed.carried) return;
        markLive('disconnected');
        startFallback();
        void network.check();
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
      if (socket || disposed || menuFeed.carried) return;
      open().catch(() => {
        // The client could not be fetched (offline): the fallback timer takes over.
        startFallback();
      });
    };
    const onOnline = () => {
      start();
    };

    const detachFeed = menuFeed.attach({
      event: (type, envelope) => {
        refresher.event(type, envelope);
      },
      connection: (live) => {
        if (live) {
          markLive('connected');
          stopFallback();
          refresher.connected();
        } else {
          markLive('disconnected');
          startFallback();
          void network.check();
        }
      },
      carried: (yes) => {
        if (yes) {
          // The table's channel is in the restaurant's room too: one socket per phone.
          socket?.disconnect();
          socket = undefined;
        } else if (navigator.onLine) {
          start();
        }
      },
    });

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    // Offline (airplane mode, P3-T06) there is nothing to connect to; the `online` event starts it.
    if (navigator.onLine) start();
    else startFallback();

    return () => {
      disposed = true;
      detachFeed();
      stopWatching();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      stopFallback();
      refresher.dispose();
      socket?.disconnect();
      markLive(null);
    };
  }, [apiUrl, restaurantId, router]);

  return null;
}
