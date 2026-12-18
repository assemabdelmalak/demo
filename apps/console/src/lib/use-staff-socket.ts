'use client';

import { useEffect, useRef, useState } from 'react';

import { type EventEnvelope, type LiveStatus } from '@radd/api-client';

import { staffSocketTarget } from './staff-socket';

export interface StaffSocketOptions {
  /** The API's public address (`NEXT_PUBLIC_API_URL` from the public env). */
  apiUrl: string;
  /** The restaurant whose staff and kitchen rooms the screen listens to. */
  restaurantId: string;
  /** A shared tablet's PIN session (`me.session.pinSession`): connects through the console. */
  pinSession: boolean;
  /** Every event once, in arrival order; the screen refetches what it names. */
  onEvent: (type: string, envelope: EventEnvelope) => void;
  /**
   * Re-reads what the screen shows (e.g. `queryClient.invalidateQueries`): on every connection
   * and on a gap in a table's versions.
   */
  resync: () => void | Promise<void>;
}

/** The socket client, fetched when a live screen opens, not with every console page. */
const loadApiClient = () => import('@radd/api-client');

/**
 * A staff screen's live connection (P4-T03.b, ADR-060): opens `/staff` for one restaurant,
 * straight to the API from a signed-in browser or through the console's own address from a
 * tablet's PIN session (`staffSocketTarget`), and re-reads the screen on every connection and on
 * a gap (`openStaffChannel`). Returns where the connection stands. The live floor (P4-T09) and
 * the kitchen display (P4-T10) build on it.
 */
export function useStaffSocket(options: StaffSocketOptions): {
  status: LiveStatus;
  retry: () => void;
} {
  const { apiUrl, restaurantId, pinSession } = options;
  const [status, setStatus] = useState<LiveStatus>({ state: 'connecting' });
  const latest = useRef(options);
  const retryRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    let disposed = false;
    let close: (() => void) | undefined;
    const target = staffSocketTarget({
      pinSession,
      apiUrl,
      consoleOrigin: window.location.origin,
    });
    void loadApiClient()
      .then(({ createStaffSocket, openStaffChannel }) => {
        if (disposed) return;
        const socket = createStaffSocket(target.baseUrl, {
          ...target.options,
          auth: { restaurantId },
        });
        const channel = openStaffChannel(socket, {
          onEvent: (type, envelope) => {
            latest.current.onEvent(type, envelope);
          },
          resync: () => latest.current.resync(),
          onStatus: (next) => {
            if (!disposed) setStatus(next);
          },
        });
        close = () => {
          channel.close();
        };
        retryRef.current = () => {
          channel.retry();
        };
      })
      .catch(() => {
        if (!disposed) setStatus({ state: 'reconnecting' });
      });
    return () => {
      disposed = true;
      retryRef.current = () => undefined;
      close?.();
    };
  }, [apiUrl, restaurantId, pinSession]);

  return {
    status,
    retry: () => {
      retryRef.current();
    },
  };
}
