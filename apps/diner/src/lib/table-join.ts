import {
  type JoinTableBody,
  type JoinTableResult,
  joinTableResultSchema,
  type MyParticipant,
  myParticipantSchema,
  participantEmojiSchema,
  participantNameSchema,
  type SessionParticipantResult,
  sessionFeedbackResultSchema,
  sessionParticipantResultSchema,
} from '@radd/shared';

import { orderRequestId } from './order-request-id';

/**
 * The phone's side of joining a table (P4-T02.b, ADR-059; GROUP_ORDERING §4): the calls, what the
 * phone keeps, and where the join stands. Only a table page loads this, with `import()`, after
 * the menu is interactive (ADR-061).
 *
 * The participant token comes back in the `rm_pt` cookie and in the answer. The cookie belongs to
 * the API's address, so the page cannot read it: the phone keeps the answer's token (with its
 * session) to open the live channel after a reload. A token alone is no use: every session route
 * and the live channel also want the same phone's `rm_dev` cookie (ADR-059).
 */

/** Why joining did not let the phone in (API error codes the screen has words for). */
export type JoinRefusal =
  'SESSION_FULL' | 'ORDERING_DISABLED' | 'RATE_LIMITED' | 'TABLE_GONE' | 'FAILED';

export type JoinAnswer =
  { kind: 'in'; result: JoinTableResult } | { kind: 'refused'; code: JoinRefusal };

type FetchImpl = typeof fetch;

const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

async function problemCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body.code === 'string' ? body.code : null;
  } catch {
    return null;
  }
}

function refusalOf(status: number, code: string | null): JoinRefusal {
  if (code === 'SESSION_FULL' || code === 'ORDERING_DISABLED' || code === 'RATE_LIMITED') {
    return code;
  }
  if (status === 429) return 'RATE_LIMITED';
  if (status === 404 || status === 410) return 'TABLE_GONE';
  return 'FAILED';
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

/**
 * Joins the table (`POST /v1/public/tables/{code}/join`): `in` with the answer (the person's
 * status says whether they are in or waiting for the table's yes), or why not. A phone without its
 * device cookie yet (the page registers it after it loads) registers it and tries once more.
 */
export async function joinTable(
  apiUrl: string,
  qrToken: string,
  body: JoinTableBody,
  fetchImpl: FetchImpl = fetch,
): Promise<JoinAnswer> {
  const send = () =>
    fetchImpl(`${apiUrl}/v1/public/tables/${encodeURIComponent(qrToken)}/join`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  try {
    let res = await send();
    if (res.status === 401) {
      await registerDevice(apiUrl, fetchImpl);
      res = await send();
    }
    if (!res.ok) return { kind: 'refused', code: refusalOf(res.status, await problemCode(res)) };
    const parsed = joinTableResultSchema.safeParse(await res.json());
    return parsed.success
      ? { kind: 'in', result: parsed.data }
      : { kind: 'refused', code: 'FAILED' };
  } catch {
    return { kind: 'refused', code: 'FAILED' };
  }
}

/** Where this phone stands at a session it joined before. */
export type MeRead =
  | { kind: 'me'; me: MyParticipant }
  /** The token ran out (or this is another phone): joining again brings the same person back. */
  | { kind: 'expired' }
  /** Not a person of this session any more: forget it. */
  | { kind: 'gone' }
  /** The session ended: staff closed the table, or it sat idle (P4-T12, `410 SESSION_CLOSED`). */
  | { kind: 'closed' };

/** `GET /v1/public/sessions/{sid}/participants/me`; throws on a passing failure. */
export async function readMe(
  apiUrl: string,
  sessionId: string,
  fetchImpl: FetchImpl = fetch,
): Promise<MeRead> {
  const res = await fetchImpl(
    `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/participants/me`,
    { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' } },
  );
  if (res.status === 401) return { kind: 'expired' };
  if (res.status === 410) return { kind: 'closed' };
  if (res.status === 403 || res.status === 404) return { kind: 'gone' };
  if (!res.ok) throw new Error(`Where the phone stands answered ${String(res.status)}.`);
  const parsed = myParticipantSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error('Where the phone stands could not be read.');
  return { kind: 'me', me: parsed.data };
}

/**
 * The host lets a waiting person in, or turns them away
 * (`POST …/participants/{pid}/approve|deny`). Null when the answer came too late or failed: the
 * person was decided on already, or the host is no longer the host.
 */
export async function decideJoin(
  apiUrl: string,
  sessionId: string,
  participantId: string,
  decision: 'approve' | 'deny',
  fetchImpl: FetchImpl = fetch,
): Promise<SessionParticipantResult | null> {
  try {
    const res = await fetchImpl(
      `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId)}/${decision}`,
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { ...JSON_HEADERS, 'idempotency-key': orderRequestId() },
        body: '{}',
      },
    );
    if (!res.ok) return null;
    const parsed = sessionParticipantResultSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The thank-you screen's rating (`POST …/feedback`, P4-T12): true once the server kept it. */
export async function rateVisit(
  apiUrl: string,
  sessionId: string,
  rating: number,
  fetchImpl: FetchImpl = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(
      `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/feedback`,
      {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { ...JSON_HEADERS, 'idempotency-key': orderRequestId() },
        body: JSON.stringify({ rating }),
      },
    );
    return res.ok && sessionFeedbackResultSchema.safeParse(await res.json()).success;
  } catch {
    return false;
  }
}

// ── What the phone keeps (localStorage) ─────────────────────────────────────────────────────────

/** The name and emoji the diner last joined with, on this phone only (ADR-059, open question 4). */
export interface SavedName {
  displayName: string;
  emoji: string | null;
}

/** The session this phone joined at one table, and the token for its live channel. */
export interface SavedTicket {
  sessionId: string;
  token: string;
}

const NAME_KEY = 'radd.diner.name';
const ticketKey = (qrToken: string) => `radd.table.${qrToken}`;

/** The storage the phone keeps things in; tests pass their own. */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storage(): KeyValueStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Storage switched off (private mode in some browsers): nothing is kept, joining still works.
    return null;
  }
}

function readJson(store: KeyValueStore | null, key: string): unknown {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(store: KeyValueStore | null, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Full or switched off: nothing is kept.
  }
}

/** The name kept from the last join, if it still passes the rules. */
export function savedName(store: KeyValueStore | null = storage()): SavedName | null {
  const value = readJson(store, NAME_KEY) as { displayName?: unknown; emoji?: unknown } | null;
  const name = participantNameSchema.safeParse(value?.displayName);
  if (!name.success) return null;
  const emoji = participantEmojiSchema.safeParse(value?.emoji);
  return { displayName: name.data, emoji: emoji.success ? emoji.data : null };
}

export function saveName(name: SavedName, store: KeyValueStore | null = storage()): void {
  writeJson(store, NAME_KEY, name);
}

export function savedTicket(
  qrToken: string,
  store: KeyValueStore | null = storage(),
): SavedTicket | null {
  const value = readJson(store, ticketKey(qrToken)) as {
    sessionId?: unknown;
    token?: unknown;
  } | null;
  if (typeof value?.sessionId !== 'string' || typeof value.token !== 'string') return null;
  return { sessionId: value.sessionId, token: value.token };
}

export function saveTicket(
  qrToken: string,
  ticket: SavedTicket,
  store: KeyValueStore | null = storage(),
): void {
  writeJson(store, ticketKey(qrToken), ticket);
}

export function forgetTicket(qrToken: string, store: KeyValueStore | null = storage()): void {
  try {
    store?.removeItem(ticketKey(qrToken));
  } catch {
    // Nothing kept.
  }
}

// ── Where the join stands ───────────────────────────────────────────────────────────────────────

/** The join's state on the table page. */
export type JoinPhase =
  /** Not at the table (yet): the pill offers to join. */
  | { kind: 'out' }
  /** Looking up a session this phone joined before (after a reload). */
  | { kind: 'restoring' }
  /** The join was sent. */
  | { kind: 'joining' }
  /** At a locked table, waiting for the table's yes until `until`. */
  | { kind: 'waiting'; sessionId: string; token: string; until: string | null }
  /** The table said no, or nobody answered in time: "Ask your table to let you in". */
  | { kind: 'turnedAway' }
  /** Joining did not work; the sheet says why. */
  | { kind: 'refused'; code: JoinRefusal }
  /** At the table. */
  | { kind: 'in'; sessionId: string; token: string }
  /**
   * The table ended while the phone was at it (P4-T12, GROUP_ORDERING §3.1, E15): the thank-you
   * screen with its rating. The next join opens a new session (E13).
   */
  | { kind: 'closed'; sessionId: string };

/** Where a join's answer leaves the phone. */
export function phaseAfterJoin(answer: JoinAnswer): JoinPhase {
  if (answer.kind === 'refused') return { kind: 'refused', code: answer.code };
  const { result } = answer;
  const ticket = { sessionId: result.session.id, token: result.token };
  switch (result.participant.status) {
    case 'active':
      return { kind: 'in', ...ticket };
    case 'pending_approval':
      return { kind: 'waiting', ...ticket, until: result.pendingUntil };
    default:
      return { kind: 'turnedAway' };
  }
}

/**
 * Where a look at a person this phone already has leaves it: in, still waiting, or turned away
 * (a person the table denied, or nobody let in within 120 s, is `removed`).
 */
export function phaseAfterMe(me: MyParticipant, token: string): JoinPhase {
  const ticket = { sessionId: me.session.id, token };
  switch (me.participant.status) {
    case 'active':
      return { kind: 'in', ...ticket };
    case 'pending_approval':
      return { kind: 'waiting', ...ticket, until: me.pendingUntil };
    default:
      return { kind: 'turnedAway' };
  }
}

/**
 * Where the phone goes once its table view ended (P4-T12), from a look at where it stands: the
 * thank-you screen when the table closed, "Ask your table to let you in" when someone removed it,
 * and back to the pill when it left (or the look failed).
 */
export function phaseAfterEnd(sessionId: string, read: MeRead | null): JoinPhase {
  if (read?.kind === 'closed') return { kind: 'closed', sessionId };
  if (read?.kind === 'me' && read.me.participant.status === 'removed')
    return { kind: 'turnedAway' };
  return { kind: 'out' };
}

/** How often a waiting phone asks whether it was let in (the answer comes within 120 s). */
export const WAITING_POLL_MS = 3_000;

/** What is wrong with a typed name, for the join sheet's message; null when it can be sent. */
export type NameProblem = 'required' | 'tooLong' | 'invalid';

export function nameProblem(raw: string): NameProblem | null {
  const tidy = raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (tidy.length === 0) return 'required';
  if (Array.from(tidy).length > 24) return 'tooLong';
  return participantNameSchema.safeParse(raw).success ? null : 'invalid';
}

/** The emoji a diner can put beside their name (UX §6.4); one tap, never required. */
export const JOIN_EMOJI = ['🙂', '😎', '🤩', '🥳', '🌶️', '🍋', '🌿', '🫒'] as const;
