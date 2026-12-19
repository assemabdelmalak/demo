import {
  type DinerCallType,
  type SessionWaiterCallView,
  sessionStateSchema,
  tableWaiterCallResultSchema,
  waiterCallResultSchema,
} from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';

import { forgetTicket, type KeyValueStore, savedTicket, saveTicket } from './table-join';

/**
 * The phone's side of waiter calls (P4-T11, ADR-065; GROUP_ORDERING §4). Loaded with the call
 * sheet, only when the diner opens it (ADR-061).
 *
 * A phone at the table calls as its person (`POST …/sessions/{sid}/waiter-calls`); a phone that
 * has not joined calls from the table's code (`POST …/tables/{qrToken}/waiter-calls`), which may
 * join it silently as "Guest": the phone then keeps the ticket a join keeps, so it reads its
 * calls' status and, at a table that orders, comes back at the table as that person.
 */

type FetchImpl = typeof fetch;

export type CallAnswer =
  | { kind: 'called'; call: SessionWaiterCallView; sessionId: string; joined: boolean }
  /** One call of each kind a minute: try again after `retryAfter` seconds. */
  | { kind: 'limited'; retryAfter: number }
  | { kind: 'failed' };

export interface CallTable {
  apiUrl: string;
  qrToken: string;
  locale: UiLocale;
}

const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function limited(res: Response): CallAnswer {
  const seconds = Number(res.headers.get('retry-after'));
  return { kind: 'limited', retryAfter: Number.isFinite(seconds) && seconds > 0 ? seconds : 60 };
}

/** `POST /v1/public/devices`: the phone's anonymous device cookie (ADR-049). */
async function registerDevice(apiUrl: string, fetchImpl: FetchImpl): Promise<void> {
  await fetchImpl(`${apiUrl}/v1/public/devices`, {
    method: 'POST',
    credentials: 'include',
    headers: JSON_HEADERS,
    body: '{}',
  });
}

async function fromSession(
  table: CallTable,
  sessionId: string,
  type: DinerCallType,
  fetchImpl: FetchImpl,
): Promise<CallAnswer | 'not-at-table'> {
  const res = await fetchImpl(
    `${table.apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/waiter-calls`,
    {
      method: 'POST',
      credentials: 'include',
      headers: JSON_HEADERS,
      body: JSON.stringify({ type }),
    },
  );
  if (res.status === 429) return limited(res);
  // No longer at that table (left, removed, the session ended): call from the table's code.
  if (res.status === 401 || res.status === 403 || res.status === 410) return 'not-at-table';
  if (!res.ok) return { kind: 'failed' };
  const read = waiterCallResultSchema.safeParse(await readJson(res));
  if (!read.success) return { kind: 'failed' };
  return { kind: 'called', call: read.data.call, sessionId, joined: false };
}

async function fromTable(
  table: CallTable,
  type: DinerCallType,
  fetchImpl: FetchImpl,
  store: KeyValueStore | null | undefined,
): Promise<CallAnswer> {
  const send = () =>
    fetchImpl(
      `${table.apiUrl}/v1/public/tables/${encodeURIComponent(table.qrToken)}/waiter-calls`,
      {
        method: 'POST',
        credentials: 'include',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type, locale: table.locale }),
      },
    );
  let res = await send();
  if (res.status === 401) {
    // No device cookie yet (the menu was read from a cache): get one, then call once more.
    await registerDevice(table.apiUrl, fetchImpl);
    res = await send();
  }
  if (res.status === 429) return limited(res);
  if (!res.ok) return { kind: 'failed' };
  const read = tableWaiterCallResultSchema.safeParse(await readJson(res));
  if (!read.success) return { kind: 'failed' };
  const { session, call, token, participant } = read.data;
  if (token && participant) saveTicket(table.qrToken, { sessionId: session.id, token }, store);
  return { kind: 'called', call, sessionId: session.id, joined: token !== null };
}

/**
 * Calls staff: as the phone's person when it holds a ticket for this table, else from the
 * table's code. Never throws; a network failure is `failed`.
 */
export async function callStaff(
  table: CallTable,
  type: DinerCallType,
  fetchImpl: FetchImpl = fetch,
  store?: KeyValueStore | null,
): Promise<CallAnswer> {
  try {
    const ticket = savedTicket(table.qrToken, store);
    if (ticket) {
      const answer = await fromSession(table, ticket.sessionId, type, fetchImpl);
      if (answer !== 'not-at-table') return answer;
      forgetTicket(table.qrToken, store);
    }
    return await fromTable(table, type, fetchImpl, store);
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * This phone's calls at its table (`GET …/state`), for a phone that is not following the table
 * live (a browse-only menu, where nobody joins). Null when the phone holds no ticket or the read
 * failed.
 */
export async function readMyCalls(
  apiUrl: string,
  qrToken: string,
  fetchImpl: FetchImpl = fetch,
  store?: KeyValueStore | null,
): Promise<SessionWaiterCallView[] | null> {
  const ticket = savedTicket(qrToken, store);
  if (!ticket) return null;
  try {
    const res = await fetchImpl(
      `${apiUrl}/v1/public/sessions/${encodeURIComponent(ticket.sessionId)}/state`,
      { credentials: 'include', headers: { accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const read = sessionStateSchema.safeParse(await readJson(res));
    if (!read.success) return null;
    return myCalls(read.data.waiterCalls, read.data.me.participantId);
  } catch {
    return null;
  }
}

/** The calls this person made, among the table's. */
export function myCalls(
  calls: readonly SessionWaiterCallView[],
  participantId: string,
): SessionWaiterCallView[] {
  return calls.filter((call) => call.participantId === participantId);
}

/** How often a phone not following the table live asks how its call stands. */
export const CALL_POLL_MS = 5_000;
