'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { type LiveStatus } from '@radd/api-client';
import {
  type RealtimeRefusal,
  type SessionState,
  sessionStateEnded,
  sessionStateSchema,
  SessionStore,
  type SessionStoreSnapshot,
} from '@radd/shared';

import { useSessionSocket } from './use-session-socket';

/** One read of `GET /v1/public/sessions/{sid}/state`: the state, or the phone is no longer let in. */
export type TableStateRead = { kind: 'state'; state: SessionState } | { kind: 'gone' };

/**
 * Reads the table's state (API §6). The participant token and the device cookie travel as cookies
 * (`credentials: 'include'`). 401, 403 and 410 mean the phone is no longer at the table (the token
 * ran out, the person was removed or waits for the host's yes, the session closed); anything else
 * that is not a readable state throws, so the socket feed tries again later.
 */
export async function readTableState(
  apiUrl: string,
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TableStateRead> {
  const res = await fetchImpl(
    `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/state`,
    { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' } },
  );
  if (res.status === 401 || res.status === 403 || res.status === 410) return { kind: 'gone' };
  if (!res.ok) throw new Error(`The table's state answered ${String(res.status)}.`);
  const parsed = sessionStateSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error("The table's state could not be read.");
  return { kind: 'state', state: parsed.data };
}

/**
 * Puts one read into the store and answers what the socket feed's `reread` wants: the version
 * read, or null once the phone is no longer at the table (the feed then ends).
 */
export function applyTableRead(store: SessionStore, read: TableStateRead): number | null {
  if (read.kind === 'gone') {
    store.end();
    return null;
  }
  store.replace(read.state);
  if (sessionStateEnded(read.state)) {
    store.end();
    return null;
  }
  return read.state.session.version;
}

/** The live connection's words for what a read answers with 401, 403 and 410. */
const NOT_AT_TABLE: readonly RealtimeRefusal[] = [
  'PARTICIPANT_TOKEN_REQUIRED',
  'PARTICIPANT_NOT_ACTIVE',
  'SESSION_CLOSED',
];

/**
 * Whether the live connection says the phone is no longer at the table. A phone that was asleep or
 * offline when the table closed never hears `session.closed`: connecting again, it is refused
 * before it can read anything, and nothing is tried again by itself (E15). Any other refusal says
 * nothing about the person.
 */
export function connectionEnded(status: LiveStatus): boolean {
  if (status.state === 'ended') return true;
  return status.state === 'refused' && (NOT_AT_TABLE as readonly string[]).includes(status.code);
}

export interface TableSessionOptions {
  /** The API's public address (`NEXT_PUBLIC_API_URL`). */
  apiUrl: string;
  sessionId: string;
  /** The participant token from the join answer; null while there is none (nothing opens). */
  token: string | null;
  /**
   * Every event the channel hears, after the store took it: the menu's public events too (sold
   * out, the rate, a new version), which the table's channel carries for `LiveMenu` (P4-T02.b).
   */
  onEvent?: (type: string, envelope: unknown) => void;
}

/**
 * The phone's live view of its table (P4-T04, ADR-061): a `SessionStore` read for the screen with
 * `useSyncExternalStore`, filled by `GET …/state` on every connection and gap and by the session
 * socket's events in between. `optimistic` shows the phone's own draft at once; the screen
 * confirms it with the version the server answered, or cancels it on a refusal. One store per
 * table: the page mounts this with the session as its React `key`.
 *
 * Only a table page loads this (with `import()`, after the menu is interactive): the menu's first
 * JavaScript never carries the store, the schemas it checks reads with, or the socket client.
 */
export function useTableSession({ apiUrl, sessionId, token, onEvent }: TableSessionOptions) {
  const resyncRef = useRef<() => void>(() => undefined);
  const onEventRef = useRef(onEvent);
  const [store] = useState(() => new SessionStore());
  // The same function for the life of the store, so a handle built on it stays the same.
  const [optimistic] = useState(
    () => (apply: (state: SessionState) => SessionState) => store.optimistic(apply),
  );
  const snapshot: SessionStoreSnapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );

  const socket = useSessionSocket({
    apiUrl,
    sessionId,
    token,
    version: store.version,
    reread: async () => applyTableRead(store, await readTableState(apiUrl, sessionId)),
    onEvent: (type, envelope) => {
      // An event the store cannot follow (unknown or unreadable): read the state again.
      if (store.receive(type, envelope) === 'reread') resyncRef.current();
      onEventRef.current?.(type, envelope);
    },
  });

  useEffect(() => {
    resyncRef.current = socket.resync;
    onEventRef.current = onEvent;
  });

  return {
    ...snapshot,
    status: socket.status,
    retry: socket.retry,
    optimistic,
  };
}
