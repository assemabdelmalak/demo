import {
  type OrderLineErrorCode,
  roundOwners,
  type RoundPriceChange,
  roundPriceChangeSchema,
  type RoundSendMode,
  sendRoundResultSchema,
  type SendRoundResult,
  type SessionItemView,
  type SessionState,
  sentStatus,
} from '@radd/shared';

import { draftUnavailable, type Unavailable } from './dish-order';
import { type Optimistic } from './draft-items';

/**
 * Sending a round from the phone (P4-T08.b, ADR-063, GROUP_ORDERING §5.3, UX §6.5): what a send
 * would take ("Send my order", or the host's "Send everyone's ready orders"), the call itself, and
 * the table as the phone shows it after the answer. Pure but for `sendRound`, which takes its
 * `fetch`. Loaded only at a table, with the rest of the table's code (ADR-061).
 *
 * The server is the final word on every check (E5, E6): the phone only keeps the button off for
 * what it already knows (a dish switched off since it was added), shows what the server found,
 * and sends again only when the person has seen it.
 */

type FetchImpl = typeof fetch;

/** What a send would take, worked out from the table as the phone shows it. */
export interface SendPlan {
  mode: RoundSendMode;
  /** Whose drafts go: the sender for `mine`; everyone ready for `all_ready`. */
  owners: string[];
  /** Those people's drafts, the sender's first, each group in the state's order. */
  lines: SessionItemView[];
  /** The lines added up (minor units), before service and tax. */
  totalMinor: number;
  /** Lines the server re-priced since they were added (E6), to show before they go. */
  priceChanged: SessionItemView[];
  /** Lines the phone knows cannot be sent now (switched off, run out or out of hours, E5). */
  unavailable: SessionItemView[];
}

/** Whether people at this table send their own orders (not staff-entry or menu-only). */
export function phonesSend(state: Pick<SessionState, 'session'>): boolean {
  return state.session.status === 'open' && sentStatus(state.session.orderingMode) !== null;
}

/** Whether this phone's person is the table's host (the one who may send everyone's). */
export function isHost(state: Pick<SessionState, 'session' | 'me'>): boolean {
  return state.session.hostParticipantId === state.me.participantId;
}

function flaggedUnavailable(item: SessionItemView, unavailable: Unavailable): boolean {
  return item.flags.includes('unavailable') || draftUnavailable(item, unavailable);
}

/**
 * What a send in `mode` would take now: the same people the server takes (`roundOwners`), so the
 * host's "1 of 2 ready" is exactly who goes, and a person who is not ready is never sent for.
 */
export function sendPlan(
  state: SessionState,
  mode: RoundSendMode,
  unavailable: Unavailable,
): SendPlan {
  const me = state.me.participantId;
  const owners = roundOwners(mode, me, state.participants);
  const order = [me, ...owners.filter((id) => id !== me)].filter((id) => owners.includes(id));
  const lines = order.flatMap((owner) =>
    state.items.filter((item) => item.participantId === owner && item.status === 'draft'),
  );
  return {
    mode,
    owners,
    lines,
    totalMinor: lines.reduce((sum, item) => sum + item.lineTotalMinor, 0),
    priceChanged: lines.filter((item) => item.priceChangedFromMinor !== null),
    unavailable: lines.filter((item) => flaggedUnavailable(item, unavailable)),
  };
}

/**
 * The lines' choices in a few words, so a problem the server found on them is dropped once the
 * person changes or removes them (an edit keeps the line's ID).
 */
export function linesSignature(lines: readonly SessionItemView[]): string {
  return JSON.stringify(
    lines.map((item) => [
      item.id,
      item.variantId,
      item.quantity,
      item.optionIds,
      item.removedIngredientIds,
      item.lineTotalMinor,
    ]),
  );
}

/** Why the server would not send a line now, in the words the sheet uses. */
export type LineProblem = 'unavailable' | 'closed' | 'choices';

export function lineProblem(code: string): LineProblem {
  if ((code as OrderLineErrorCode) === 'ITEM_UNAVAILABLE') return 'unavailable';
  if ((code as OrderLineErrorCode) === 'SCHEDULE_CLOSED') return 'closed';
  return 'choices';
}

/** Answers that keep the button's words to one line each in the sheet. */
export type SendProblem =
  | 'NOTHING_TO_SEND'
  | 'HOST_ONLY'
  | 'ORDERING_DISABLED'
  | 'SESSION_NOT_OPEN'
  | 'NOT_AT_TABLE'
  | 'OFFLINE'
  | 'FAILED';

export type SendAnswer =
  | { ok: true; result: SendRoundResult }
  | { ok: false; problem: 'PRICE_CHANGED'; changes: RoundPriceChange[]; sessionVersion: number }
  | { ok: false; problem: 'LINES'; lines: { itemId: string; problem: LineProblem }[] }
  | { ok: false; problem: 'RATE_LIMITED'; retryAfter: number }
  | { ok: false; problem: SendProblem };

/**
 * Whether a send that got this answer may be tried again with the same `Idempotency-Key` (E11):
 * the request may have gone through (no answer, or the server failed), so the same key brings
 * back the same round instead of a second one. Any answer the server gave on purpose is replayed
 * for the same key, so the next try needs a new one.
 */
export function keepsKey(answer: SendAnswer): boolean {
  return !answer.ok && (answer.problem === 'OFFLINE' || answer.problem === 'FAILED');
}

interface Problem {
  code?: unknown;
  changes?: unknown;
  sessionVersion?: unknown;
  items?: unknown;
  retryAfter?: unknown;
}

async function problemOf(res: Response): Promise<Problem> {
  try {
    const json: unknown = await res.json();
    return typeof json === 'object' && json !== null ? json : {};
  } catch {
    return {};
  }
}

function retryAfterOf(res: Response, problem: Problem): number {
  const header = Number(res.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  const body = Number(problem.retryAfter);
  return Number.isFinite(body) && body > 0 ? Math.ceil(body) : 10;
}

/** The server's refusal as the sheet shows it. */
export async function readRefusal(res: Response): Promise<SendAnswer> {
  const problem = await problemOf(res);
  const code = typeof problem.code === 'string' ? problem.code : null;
  if (code === 'PRICE_CHANGED') {
    const changes = roundPriceChangeSchema.array().safeParse(problem.changes);
    const version = Number(problem.sessionVersion);
    return {
      ok: false,
      problem: 'PRICE_CHANGED',
      changes: changes.success ? changes.data : [],
      sessionVersion: Number.isInteger(version) ? version : 0,
    };
  }
  if (Array.isArray(problem.items)) {
    const lines = problem.items.flatMap((entry: unknown) => {
      const line = entry as { itemId?: unknown; code?: unknown };
      return typeof line.itemId === 'string' && typeof line.code === 'string'
        ? [{ itemId: line.itemId, problem: lineProblem(line.code) }]
        : [];
    });
    if (lines.length > 0) return { ok: false, problem: 'LINES', lines };
  }
  if (res.status === 429 || code === 'RATE_LIMITED') {
    return { ok: false, problem: 'RATE_LIMITED', retryAfter: retryAfterOf(res, problem) };
  }
  switch (code) {
    case 'NOTHING_TO_SEND':
    case 'HOST_ONLY':
    case 'ORDERING_DISABLED':
    case 'SESSION_NOT_OPEN':
      return { ok: false, problem: code };
    case 'SESSION_CLOSED':
      return { ok: false, problem: 'SESSION_NOT_OPEN' };
  }
  if (res.status === 401 || res.status === 403 || res.status === 410) {
    return { ok: false, problem: 'NOT_AT_TABLE' };
  }
  return { ok: false, problem: 'FAILED' };
}

/** The table as the send left it: the lines sent, the round, and the senders no longer ready. */
export function withRound(
  state: SessionState,
  result: SendRoundResult,
  owners: readonly string[],
): SessionState {
  const sent = new Map(result.items.map((item) => [item.id, item]));
  const unready = new Set(owners);
  return {
    ...state,
    items: state.items.map((item) => sent.get(item.id) ?? item),
    rounds: [...state.rounds.filter((round) => round.id !== result.round.id), result.round],
    participants: state.participants.map((person) =>
      unready.has(person.id) ? { ...person, isReady: false } : person,
    ),
  };
}

/** The table with the server's new prices on the lines it re-priced, until its events come. */
export function withPriceChanges(
  state: SessionState,
  changes: readonly RoundPriceChange[],
): SessionState {
  const changed = new Map(changes.map((change) => [change.itemId, change]));
  return {
    ...state,
    items: state.items.map((item) => {
      const change = changed.get(item.id);
      if (!change) return item;
      return {
        ...item,
        lineTotalMinor: change.toMinor,
        priceChangedFromMinor: change.fromMinor,
        flags: item.flags.includes('price_changed')
          ? item.flags
          : [...item.flags, 'price_changed' as const],
      };
    }),
  };
}

export interface SendRoundOptions {
  apiUrl: string;
  sessionId: string;
  optimistic: Optimistic;
  fetchImpl?: FetchImpl;
}

/**
 * Sends the plan's drafts (`POST /v1/public/sessions/{sid}/rounds`). `key` is the
 * `Idempotency-Key`: keep it for a retry after `keepsKey` (E11), make a new one otherwise.
 * `confirmPriceChanges` says the person saw the new prices of the lines the sheet listed (E6).
 * The answer is laid over the table at once, so the lines leave "Draft" without waiting for the
 * table's event.
 */
export async function sendRound(
  { apiUrl, sessionId, optimistic, fetchImpl = fetch }: SendRoundOptions,
  plan: Pick<SendPlan, 'mode' | 'owners'>,
  confirmPriceChanges: boolean,
  key: string,
): Promise<SendAnswer> {
  let res: Response;
  try {
    res = await fetchImpl(`${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/rounds`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify({ mode: plan.mode, confirmPriceChanges }),
    });
  } catch {
    return { ok: false, problem: 'OFFLINE' };
  }
  if (!res.ok) {
    const answer = await readRefusal(res);
    if (!answer.ok && answer.problem === 'PRICE_CHANGED' && answer.changes.length > 0) {
      const { changes, sessionVersion } = answer;
      optimistic((state) => withPriceChanges(state, changes)).confirm(sessionVersion);
    }
    return answer;
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, problem: 'FAILED' };
  }
  const parsed = sendRoundResultSchema.safeParse(json);
  if (!parsed.success) return { ok: false, problem: 'FAILED' };
  const result = parsed.data;
  optimistic((state) => withRound(state, result, plan.owners)).confirm(result.session.version);
  return { ok: true, result };
}
