'use client';

import { useEffect, useRef, useState } from 'react';

import { type EventEnvelope, type LiveStatus } from '@radd/api-client';

export interface SessionSocketOptions {
  /** The API's public address (`NEXT_PUBLIC_API_URL`). */
  apiUrl: string;
  sessionId: string;
  /** The participant token from the join answer; null while there is none (nothing opens). */
  token: string | null;
  /** The session version the phone shows now; read once per connection. */
  version: number;
  /**
   * Reads the session again and replaces what the phone shows; resolves with the version read, or
   * null when the phone is no longer at the table. Throws on a passing failure (tried again).
   */
  reread: () => Promise<number | null>;
  /** Every event, in order: session events one version at a time. */
  onEvent: (type: string, envelope: EventEnvelope) => void;
}

/** The API and socket clients, loaded with the ordering code, never with the menu (ADR-061). */
const loadApiClient = () => import('@radd/api-client');

/**
 * A participant's live connection to their table (P4-T03.b, ADR-060): opens `/diner` with the
 * participant token and the phone's own `rm_dev` cookie, re-reads the session on every connection
 * and on a gap, applies events one version at a time and says it is still there every 25 s
 * (`openSessionChannel`). Returns where the connection stands; a refusal's code says what the page
 * does next (`PARTICIPANT_PENDING`: wait for the host's yes, then `retry`).
 *
 * The socket client is fetched with `import()`, so only a page that opens a table's session pays
 * for it, and only after the menu is interactive (ADR-057, ADR-061). The table page itself opens
 * this through `useTableSession` (P4-T04), in place of the public socket `LiveMenu` opens for
 * browsing.
 */
export function useSessionSocket(options: SessionSocketOptions): {
  status: LiveStatus;
  retry: () => void;
  /** Reads the session again now, as on a gap (an event the store could not follow). */
  resync: () => void;
} {
  const { apiUrl, sessionId, token } = options;
  const [status, setStatus] = useState<LiveStatus>({ state: 'connecting' });
  const latest = useRef(options);
  const retryRef = useRef<() => void>(() => undefined);
  const resyncRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    if (!token) return;
    let disposed = false;
    let close: (() => void) | undefined;
    void loadApiClient()
      .then(({ createDinerSocket, openSessionChannel }) => {
        if (disposed) return;
        const channel = openSessionChannel(createDinerSocket(apiUrl, { auth: { token } }), {
          sessionId,
          version: latest.current.version,
          reread: () => latest.current.reread(),
          onEvent: (type, envelope) => {
            latest.current.onEvent(type, envelope);
          },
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
        resyncRef.current = () => {
          void channel.feed.resync();
        };
      })
      .catch(() => {
        // Offline: the client could not be fetched. Ordering is off until the page reconnects.
        if (!disposed) setStatus({ state: 'reconnecting' });
      });
    return () => {
      disposed = true;
      retryRef.current = () => undefined;
      resyncRef.current = () => undefined;
      close?.();
    };
  }, [apiUrl, sessionId, token]);

  return {
    status,
    retry: () => {
      retryRef.current();
    },
    resync: () => {
      resyncRef.current();
    },
  };
}
