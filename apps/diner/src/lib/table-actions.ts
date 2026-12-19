import { myParticipantSchema, type SessionState, sessionViewSchema } from '@radd/shared';

import { type Optimistic } from './draft-items';
import { orderRequestId } from './order-request-id';

/**
 * The Table sheet's own changes (P4-T07): "I'm ready" (GO §5.3) and, for the host, whether
 * newcomers wait for a yes (GO §3.4). Each is shown at once (`optimistic`) and confirmed at the
 * version the server answered, or taken back on a refusal. Loaded only at a table (ADR-061).
 */

type FetchImpl = typeof fetch;

const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

export interface TableActionOptions {
  apiUrl: string;
  sessionId: string;
  optimistic: Optimistic;
  fetchImpl?: FetchImpl;
  newKey?: () => string;
}

/** The state with this phone's person ready, or not. */
export function withReady(state: SessionState, isReady: boolean): SessionState {
  const me = state.me.participantId;
  return {
    ...state,
    participants: state.participants.map((person) =>
      person.id === me ? { ...person, isReady } : person,
    ),
  };
}

export function withLocked(state: SessionState, isLocked: boolean): SessionState {
  return { ...state, session: { ...state.session, isLocked } };
}

async function call(
  fetchImpl: FetchImpl,
  url: string,
  init: RequestInit,
  readVersion: (json: unknown) => number | null,
): Promise<number | null> {
  try {
    const res = await fetchImpl(url, { credentials: 'include', cache: 'no-store', ...init });
    if (!res.ok) return null;
    return readVersion(await res.json());
  } catch {
    return null;
  }
}

/** Says this phone's person is ready to send, or not; true once the server took it. */
export async function setReady(
  {
    apiUrl,
    sessionId,
    optimistic,
    fetchImpl = fetch,
    newKey = () => orderRequestId(),
  }: TableActionOptions,
  isReady: boolean,
): Promise<boolean> {
  const shown = optimistic((state) => withReady(state, isReady));
  const version = await call(
    fetchImpl,
    `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/participants/me`,
    {
      method: 'PATCH',
      headers: { ...JSON_HEADERS, 'idempotency-key': newKey() },
      body: JSON.stringify({ isReady }),
    },
    (json) => {
      const parsed = myParticipantSchema.safeParse(json);
      return parsed.success ? parsed.data.session.version : null;
    },
  );
  if (version === null) {
    shown.cancel();
    return false;
  }
  shown.confirm(version);
  return true;
}

/** The host locks the table (newcomers wait for a yes) or opens it again. */
export async function setLocked(
  {
    apiUrl,
    sessionId,
    optimistic,
    fetchImpl = fetch,
    newKey = () => orderRequestId(),
  }: TableActionOptions,
  isLocked: boolean,
): Promise<boolean> {
  const shown = optimistic((state) => withLocked(state, isLocked));
  const version = await call(
    fetchImpl,
    `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/${isLocked ? 'lock' : 'unlock'}`,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'idempotency-key': newKey() },
      body: '{}',
    },
    (json) => {
      const parsed = sessionViewSchema.safeParse(json);
      return parsed.success ? parsed.data.version : null;
    },
  );
  if (version === null) {
    shown.cancel();
    return false;
  }
  shown.confirm(version);
  return true;
}

/** What leaving or removing answered: done, or the API's code (`PARTICIPANT_HAS_ITEMS`…). */
export type ExitAnswer = { ok: true } | { ok: false; code: string | null };

async function exitCall(fetchImpl: FetchImpl, url: string, key: string): Promise<ExitAnswer> {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { ...JSON_HEADERS, 'idempotency-key': key },
      body: '{}',
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
    return { ok: false, code: typeof body?.code === 'string' ? body.code : null };
  } catch {
    return { ok: false, code: null };
  }
}

/**
 * This person leaves the table (P4-T12, GROUP_ORDERING §3.4): what they sent stays theirs. The
 * table's event then ends this phone's view; nothing is shown before the server agrees.
 */
export function leaveTable({
  apiUrl,
  sessionId,
  fetchImpl = fetch,
  newKey = () => orderRequestId(),
}: Omit<TableActionOptions, 'optimistic'>): Promise<ExitAnswer> {
  return exitCall(
    fetchImpl,
    `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/participants/me/leave`,
    newKey(),
  );
}

/** The host takes someone with nothing sent off the table (GROUP_ORDERING §3.4). */
export function removeFromTable(
  {
    apiUrl,
    sessionId,
    fetchImpl = fetch,
    newKey = () => orderRequestId(),
  }: Omit<TableActionOptions, 'optimistic'>,
  participantId: string,
): Promise<ExitAnswer> {
  return exitCall(
    fetchImpl,
    `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/remove`,
    newKey(),
  );
}
