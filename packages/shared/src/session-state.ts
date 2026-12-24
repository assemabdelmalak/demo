import { type z } from 'zod';

import {
  billUpdatedPayloadSchema,
  itemRemovedPayloadSchema,
  itemUpsertedPayloadSchema,
  participantLeftPayloadSchema,
  participantPayloadSchema,
  paymentPayloadSchema,
  roundPayloadSchema,
  sessionClosedPayloadSchema,
  sessionTransferredPayloadSchema,
  sessionUpdatedPayloadSchema,
  waiterCallUpdatedPayloadSchema,
} from './realtime.js';
import {
  type SessionItemView,
  type SessionRoundView,
  type SessionState,
  type SessionStateParticipant,
  type SessionWaiterCallView,
} from './sessions.js';

/**
 * The diner's session store (P4-T04, ADR-061): the state a phone at a table shows, kept current
 * by applying the session room's events (GROUP_ORDERING §9) to the last `GET …/state` read.
 *
 * - The reducers are pure: `applySessionEvent(state, type, payload)` returns the next state, says
 *   the event is old, or asks for a re-read when it cannot apply it (a gap, a payload it cannot
 *   read, an event type it does not know). A re-read is always safe: Postgres is the truth.
 * - `SessionStore` holds the read state and the phone's own optimistic changes, and suits React's
 *   `useSyncExternalStore` (one snapshot object per change). It has no React and no socket, so the
 *   API's integration tests drive the very same code the phone runs.
 *
 * Everything in a state is kept in one order, the order `GET …/state` reads it in, so a phone
 * that applied events and a phone that just read the state hold equal values: people by when they
 * joined, lines by when they were added (UUIDv7), rounds by number, calls by when they were made.
 */

/** Session statuses a phone can still order in; the others end the phone's view. */
const LIVE_STATUSES: ReadonlySet<string> = new Set(['open', 'bill_requested']);

// The order's events, as later Phase 4 tasks emit them (P4-T05 to P4-T12). They carry whole DTOs,
// as `GET …/state` shows them, so a phone needs no second read to show a change.

// `item.upserted` and `item.removed` are emitted since P4-T05.a; their schemas live with the
// other registered events in `realtime.ts`.
// `round.submitted` (P4-T08.a) and `round.decided` (P4-T09.a) carry `roundPayloadSchema`, kept
// with the other registered events in `realtime.ts`.
// `waiter_call.updated` (P4-T11) carries `waiterCallUpdatedPayloadSchema`, kept with the other
// registered events in `realtime.ts`.
// `session.closed` (P4-T12) carries `sessionClosedPayloadSchema`, kept with the other registered
// events in `realtime.ts`: staff closed the table, or the worker let an idle one go.
// `bill.updated` (P5-T02.a) carries `billUpdatedPayloadSchema`, kept there too: the bill's totals
// with the split and the locked rate, which `session.updated` does not hold.
// `payment.recorded` and `payment.voided` (P5-T03.a) carry `paymentPayloadSchema`, kept there too.

export type SessionEventResult =
  /** The event moved the state on. */
  | { kind: 'applied'; state: SessionState }
  /** Not this session's, or older than the state: nothing to do. */
  | { kind: 'ignored' }
  /** The state cannot follow this event: read it again (`GET …/state`). */
  | { kind: 'reread'; reason: 'gap' | 'unreadable' | 'unknown' };

const byJoin = (a: SessionStateParticipant, b: SessionStateParticipant) =>
  a.joinedAt < b.joinedAt ? -1 : a.joinedAt > b.joinedAt ? 1 : a.id < b.id ? -1 : 1;
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byNumber = (a: SessionRoundView, b: SessionRoundView) => a.number - b.number;
const byCreated = (a: SessionWaiterCallView, b: SessionWaiterCallView) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : byId(a, b);

function upsert<T extends { id: string }>(list: readonly T[], next: T): T[] {
  const index = list.findIndex((entry) => entry.id === next.id);
  if (index === -1) return [...list, next];
  const copy = [...list];
  copy[index] = next;
  return copy;
}

/**
 * The state in its one order, with each person's role following the session's host (one change
 * that moves the host sends the new host's event and the session's, but not the former host's).
 */
export function normalizeSessionState(state: SessionState): SessionState {
  const host = state.session.hostParticipantId;
  return {
    ...state,
    participants: state.participants
      .map((person) => {
        if (host === null) return person;
        const role: SessionStateParticipant['role'] = person.id === host ? 'host' : 'guest';
        return person.role === role ? person : { ...person, role };
      })
      .sort(byJoin),
    items: [...state.items].sort(byId),
    rounds: [...state.rounds].sort(byNumber),
    waiterCalls: [...state.waiterCalls].sort(byCreated),
  };
}

function withParticipant(
  state: SessionState,
  participant: z.infer<typeof participantPayloadSchema>['participant'],
): SessionState {
  const known = state.participants.find((person) => person.id === participant.id);
  // People turned away or removed leave the table's list, as `GET …/state` leaves them out.
  if (participant.status === 'removed') {
    return { ...state, participants: state.participants.filter((p) => p.id !== participant.id) };
  }
  // Presence is only read with the state; a person who just acted is there now.
  const online = known?.online ?? !participant.addedByStaff;
  return { ...state, participants: upsert(state.participants, { ...participant, online }) };
}

function withItems(state: SessionState, items: readonly SessionItemView[]): SessionState {
  let next = state.items;
  for (const item of items) {
    next =
      item.status === 'removed' ? next.filter((entry) => entry.id !== item.id) : upsert(next, item);
  }
  return { ...state, items: next };
}

/** One event's change to the state; undefined when the payload cannot be read. */
function reduce(
  state: SessionState,
  type: string,
  payload: unknown,
): SessionState | 'unknown' | undefined {
  switch (type) {
    case 'session.updated': {
      const read = sessionUpdatedPayloadSchema.safeParse(payload);
      if (!read.success) return undefined;
      const { status, isLocked, hostParticipantId } = read.data;
      return { ...state, session: { ...state.session, status, isLocked, hostParticipantId } };
    }
    case 'session.transferred': {
      // The table's number is the page's, not the state's: the phone keeps its state as it is.
      if (!sessionTransferredPayloadSchema.safeParse(payload).success) return undefined;
      return state;
    }
    case 'session.closed': {
      const read = sessionClosedPayloadSchema.safeParse(payload);
      if (!read.success) return undefined;
      return { ...state, session: { ...state.session, status: read.data.status } };
    }
    case 'participant.joined':
    case 'participant.updated':
    case 'participant.join_requested': {
      const read = participantPayloadSchema.safeParse(payload);
      return read.success ? withParticipant(state, read.data.participant) : undefined;
    }
    case 'participant.left': {
      const read = participantLeftPayloadSchema.safeParse(payload);
      return read.success ? withParticipant(state, read.data.participant) : undefined;
    }
    case 'item.upserted': {
      const read = itemUpsertedPayloadSchema.safeParse(payload);
      return read.success ? withItems(state, [read.data.item]) : undefined;
    }
    case 'item.removed': {
      const read = itemRemovedPayloadSchema.safeParse(payload);
      if (!read.success) return undefined;
      return { ...state, items: state.items.filter((item) => item.id !== read.data.itemId) };
    }
    case 'round.submitted':
    case 'round.decided': {
      const read = roundPayloadSchema.safeParse(payload);
      if (!read.success) return undefined;
      const next = withItems(state, read.data.items);
      return { ...next, rounds: upsert(next.rounds, read.data.round) };
    }
    case 'waiter_call.updated': {
      const read = waiterCallUpdatedPayloadSchema.safeParse(payload);
      if (!read.success) return undefined;
      return { ...state, waiterCalls: upsert(state.waiterCalls, read.data.call) };
    }
    case 'bill.updated': {
      const read = billUpdatedPayloadSchema.safeParse(payload);
      if (!read.success) return undefined;
      const { summary, splitMode, lbpRateSnapshot } = read.data;
      return {
        ...state,
        session: { ...state.session, splitMode, lbpRateSnapshot },
        billSummary: summary,
      };
    }
    case 'payment.recorded':
    case 'payment.voided': {
      // The state holds totals only, which `bill.updated` of the same change brings.
      return paymentPayloadSchema.safeParse(payload).success ? state : undefined;
    }
    default:
      // A session event this phone does not know yet (a newer server): the state cannot follow.
      return 'unknown';
  }
}

/**
 * Applies one session-room event to the state (GROUP_ORDERING §9). An event of the next version
 * applies; one of the state's own version applies too, since one change can send several events
 * (`SessionFeed` already lets through only the ones a re-read did not cover); an older one, or
 * another session's, is ignored; a later one means events were missed. The event's version
 * becomes the state's.
 */
export function applySessionEvent(
  state: SessionState,
  type: string,
  payload: unknown,
): SessionEventResult {
  if (typeof payload !== 'object' || payload === null) return { kind: 'ignored' };
  const { sessionId, sessionVersion } = payload as {
    sessionId?: unknown;
    sessionVersion?: unknown;
  };
  // The menu's public events reach the same socket; they are not the session's.
  if (sessionId !== state.session.id || typeof sessionVersion !== 'number') {
    return { kind: 'ignored' };
  }
  // `session.opened` goes to the staff room only; a phone has nothing to do with it.
  if (type === 'session.opened') return { kind: 'ignored' };
  const held = state.session.version;
  if (sessionVersion < held) return { kind: 'ignored' };
  if (sessionVersion > held + 1) return { kind: 'reread', reason: 'gap' };
  const next = reduce(state, type, payload);
  if (next === 'unknown') return { kind: 'reread', reason: 'unknown' };
  if (next === undefined) return { kind: 'reread', reason: 'unreadable' };
  return {
    kind: 'applied',
    state: normalizeSessionState({
      ...next,
      session: { ...next.session, version: sessionVersion },
    }),
  };
}

/** True when the phone is no longer at a table it can order at. */
export function sessionStateEnded(state: SessionState): boolean {
  if (!LIVE_STATUSES.has(state.session.status)) return true;
  const me = state.participants.find((person) => person.id === state.me.participantId);
  return me?.status !== 'active';
}

/** What the store hands the screen: one object per change, for `useSyncExternalStore`. */
export interface SessionStoreSnapshot {
  /** What the phone shows: the last read and the events since, with its own changes on top. */
  readonly state: SessionState | null;
  /** The same without the phone's own changes: what the server confirmed. */
  readonly confirmed: SessionState | null;
  /** The session ended, or this phone is no longer at the table. */
  readonly ended: boolean;
  /** Own changes not yet confirmed. */
  readonly pending: number;
}

/** A change the phone shows before the server confirms it. */
export interface OptimisticChange {
  /**
   * The server accepted it; its answer named the session's version after it. The change stays on
   * top until the state reaches that version (by an event or a read), so nothing flickers back.
   */
  confirm(version: number): void;
  /** The server refused it (or it failed): the phone shows the confirmed state again. */
  cancel(): void;
}

interface Overlay {
  apply: (state: SessionState) => SessionState;
  /** Dropped once the confirmed state reaches this version. */
  until: number | null;
}

export interface SessionStoreOptions {
  /** The store cannot follow an event: read the state again (the socket feed's `resync`). */
  onReread?: (reason: 'gap' | 'unreadable' | 'unknown') => void;
}

/**
 * Holds one phone's view of its table (ADR-061). `replace` takes a `GET …/state` read, `receive`
 * an event; `optimistic` lays the phone's own change over the confirmed state until the state
 * reaches the version the server's answer named (reconciled by version, never by guesswork).
 */
export class SessionStore {
  private confirmed: SessionState | null = null;
  private overlays: Overlay[] = [];
  private stopped = false;
  private snapshot: SessionStoreSnapshot = {
    state: null,
    confirmed: null,
    ended: false,
    pending: 0,
  };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: SessionStoreOptions = {}) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SessionStoreSnapshot => this.snapshot;

  /** The session version the store holds (0 before the first read). */
  get version(): number {
    return this.confirmed?.session.version ?? 0;
  }

  /**
   * A fresh read of the state. It replaces the state unless events already took it further (a
   * read that answered late); either way it settles own changes it covers.
   */
  replace(state: SessionState): void {
    if (this.confirmed && state.session.version < this.confirmed.session.version) return;
    this.confirmed = normalizeSessionState(state);
    this.publish();
  }

  /** One event from the session's socket; asks for a re-read when it cannot follow it. */
  receive(type: string, envelope: { payload?: unknown }): SessionEventResult['kind'] {
    if (!this.confirmed || this.stopped) return 'ignored';
    const result = applySessionEvent(this.confirmed, type, envelope.payload);
    if (result.kind === 'applied') {
      this.confirmed = result.state;
      this.publish();
    } else if (result.kind === 'reread') {
      this.options.onReread?.(result.reason);
    }
    return result.kind;
  }

  /** Shows `apply`'s change at once; `confirm` or `cancel` it once the server answered. */
  optimistic(apply: (state: SessionState) => SessionState): OptimisticChange {
    const overlay: Overlay = { apply, until: null };
    this.overlays.push(overlay);
    this.publish();
    return {
      confirm: (version) => {
        if (!this.overlays.includes(overlay)) return;
        overlay.until = version;
        this.publish();
      },
      cancel: () => {
        const before = this.overlays.length;
        this.overlays = this.overlays.filter((entry) => entry !== overlay);
        if (this.overlays.length !== before) this.publish();
      },
    };
  }

  /** The phone left the table for good (the feed ended): nothing more is applied. */
  end(): void {
    this.stopped = true;
    this.overlays = [];
    this.publish();
  }

  private publish(): void {
    const confirmed = this.confirmed;
    if (confirmed) {
      const reached = confirmed.session.version;
      this.overlays = this.overlays.filter(
        (entry) => entry.until === null || entry.until > reached,
      );
    }
    let state = confirmed;
    if (state) {
      for (const overlay of this.overlays) state = overlay.apply(state);
      if (this.overlays.length > 0) state = normalizeSessionState(state);
    }
    this.snapshot = {
      state,
      confirmed,
      ended: this.stopped || (confirmed !== null && sessionStateEnded(confirmed)),
      pending: this.overlays.length,
    };
    for (const listener of this.listeners) listener();
  }
}
