import { type DinerSocket, type EventEnvelope, type StaffSocket } from './events.js';

/**
 * The live channel's clients (P4-T03.b, ADR-060): what a phone at a table and a staff screen do
 * with their socket, without React, so both apps and the API's integration tests share one copy.
 *
 * Postgres is the source of truth; events only say what changed (ADR-028). A phone keeps the
 * session's `version` from its last read, applies an event whose `sessionVersion` is exactly one
 * more, ignores older ones, and re-reads the session over REST on a gap and on every connection
 * (GROUP_ORDERING §9). The first connection counts too: events sent between the REST read and the
 * socket opening would otherwise be lost. Staff screens re-read everything they show on every
 * connection and on a gap in any table's versions.
 */

/** Timers, so tests can drive them; the defaults are the platform's own. */
export interface LiveTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const platformTimers: LiveTimers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (handle) => {
    globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>);
  },
};

/** How often a participant's phone pings (`PRESENCE_PING_INTERVAL_MS` in `@radd/shared`). */
export const LIVE_PRESENCE_PING_MS = 25_000;
/** A failed re-read is tried again after 1 s, then 2, 4, … at most 30 s apart. */
export const LIVE_RETRY_MS = { first: 1_000, max: 30_000 } as const;
/** Events kept while a re-read runs; older ones are covered by the re-read itself. */
const MAX_QUEUED_EVENTS = 500;
/** Event IDs remembered to drop one delivered twice (delivery is at least once). */
const SEEN_EVENT_IDS = 256;

/** Why the server refused or dropped a connection, from the `connect_error`'s `data.code`. */
export type LiveRefusal = string;

/** The part of a socket the channels use; `DinerSocket` and `StaffSocket` both have it. */
interface ChannelSocket {
  readonly active: boolean;
  readonly connected: boolean;
  on(event: string, listener: (...args: never[]) => void): unknown;
  off(event: string, listener: (...args: never[]) => void): unknown;
  onAny(listener: (type: string, ...args: unknown[]) => void): unknown;
  offAny(listener: (type: string, ...args: unknown[]) => void): unknown;
  emit(event: string): unknown;
  connect(): unknown;
  disconnect(): unknown;
}

/** Socket.IO's reason when the server ended the connection; it does not reconnect by itself. */
const SERVER_DISCONNECT = 'io server disconnect';
/** Socket.IO's reason when this side called `disconnect()`. */
const CLIENT_DISCONNECT = 'io client disconnect';

/** Where an event stands against the version a client holds. */
export type VersionStep = 'apply' | 'stale' | 'gap';

/**
 * One change can send several events, all with the version after it (a join that makes someone
 * host sends `participant.joined` and `session.updated`, P4-T04). So an event of the version held
 * applies too while that version's batch is open: the client reached it by applying an event of
 * it, not by a re-read, which already covers every event of the version it read.
 */
export function versionStep(held: number, incoming: number, batchOpen = false): VersionStep {
  if (incoming === held && batchOpen) return 'apply';
  if (incoming <= held) return 'stale';
  return incoming === held + 1 ? 'apply' : 'gap';
}

/** The session and version a session event names, or undefined for any other event. */
export function sessionVersionOf(
  envelope: unknown,
): { sessionId: string; version: number } | undefined {
  if (typeof envelope !== 'object' || envelope === null) return undefined;
  const { payload } = envelope as { payload?: unknown };
  if (typeof payload !== 'object' || payload === null) return undefined;
  const { sessionId, sessionVersion } = payload as {
    sessionId?: unknown;
    sessionVersion?: unknown;
  };
  if (typeof sessionId !== 'string') return undefined;
  if (typeof sessionVersion !== 'number' || !Number.isInteger(sessionVersion)) return undefined;
  if (sessionVersion < 1) return undefined;
  return { sessionId, version: sessionVersion };
}

/** Remembers recent event IDs, so an event delivered twice is handled once. */
class SeenEvents {
  private readonly ids = new Set<string>();

  /** True the first time an ID is seen; events without an ID always pass. */
  first(envelope: unknown): boolean {
    const id =
      typeof envelope === 'object' && envelope !== null
        ? (envelope as { eventId?: unknown }).eventId
        : undefined;
    if (typeof id !== 'string') return true;
    if (this.ids.has(id)) return false;
    this.ids.add(id);
    if (this.ids.size > SEEN_EVENT_IDS) {
      const [oldest] = this.ids;
      if (oldest !== undefined) this.ids.delete(oldest);
    }
    return true;
  }
}

function retryDelay(attempt: number): number {
  return Math.min(LIVE_RETRY_MS.first * 2 ** attempt, LIVE_RETRY_MS.max);
}

export interface SessionFeedOptions {
  sessionId: string;
  /** The session's version the phone already shows (from the join answer or its last read). */
  version: number;
  /**
   * Reads the session again over REST and replaces what the phone shows. Resolves with the version
   * it read, or with null when the phone is no longer at the table (the session closed, the person
   * left or was removed): the feed then stops. Throws on a passing failure: tried again later.
   */
  reread: () => Promise<number | null>;
  /** Every event to apply, in order: session events one version at a time, others as they come. */
  onEvent: (type: string, envelope: EventEnvelope) => void;
  /** The feed stopped because `reread` said the phone is no longer at the table. */
  onEnded?: () => void;
  /** A re-read started (true) or the feed is live again (false). */
  onResyncing?: (resyncing: boolean) => void;
  timers?: LiveTimers;
}

interface QueuedEvent {
  type: string;
  envelope: EventEnvelope;
  version: number;
}

type FeedState = 'live' | 'rereading' | 'waiting' | 'ended';

/**
 * The phone's ordering of one session's events (GROUP_ORDERING §9). Events of other sessions are
 * dropped; events with no session version (the menu's public events) pass straight through.
 * While a re-read runs or waits to be tried again, session events are queued and applied after it,
 * so nothing the re-read did not cover is lost and nothing it covered is applied twice.
 */
export class SessionFeed {
  private held: number;
  /** `held` came from applying an event, so more events of that version may follow. */
  private batchOpen = false;
  private state: FeedState = 'live';
  private queue: QueuedEvent[] = [];
  private running: Promise<void> | undefined;
  private retry: unknown;
  private failures = 0;
  private readonly seen = new SeenEvents();
  private readonly timers: LiveTimers;

  constructor(private readonly options: SessionFeedOptions) {
    this.held = options.version;
    this.timers = options.timers ?? platformTimers;
  }

  /** The session version the phone shows now. */
  get version(): number {
    return this.held;
  }

  /** False once `reread` said the phone is no longer at the table, or after `stop()`. */
  get active(): boolean {
    return this.state !== 'ended';
  }

  /** True while a re-read runs or waits to be tried again. */
  get resyncing(): boolean {
    return this.state === 'rereading' || this.state === 'waiting';
  }

  /** One event from the socket, in the order it arrived. */
  receive(type: string, envelope: unknown): void {
    if (this.state === 'ended' || !this.seen.first(envelope)) return;
    const named = sessionVersionOf(envelope);
    if (!named) {
      this.options.onEvent(type, envelope as EventEnvelope);
      return;
    }
    if (named.sessionId !== this.options.sessionId) return;
    const event = { type, envelope: envelope as EventEnvelope, version: named.version };
    if (this.state === 'live') this.step(event);
    else this.enqueue(event);
  }

  /**
   * Reads the session again (on every connection, and on a gap). Calls made while one runs share
   * it. Resolves once it has read the session or has given up for now (it is then tried again).
   */
  resync(): Promise<void> {
    if (this.state === 'ended') return Promise.resolve();
    if (this.running) return this.running;
    if (this.retry !== undefined) {
      this.timers.clearTimeout(this.retry);
      this.retry = undefined;
    }
    if (this.state === 'live') this.options.onResyncing?.(true);
    this.state = 'rereading';
    // Always after this call returns, so `running` is set before the re-read can finish.
    const run = Promise.resolve().then(() => this.reread());
    this.running = run;
    return run;
  }

  /** Stops for good: nothing is applied or re-read after this. */
  stop(): void {
    if (this.retry !== undefined) this.timers.clearTimeout(this.retry);
    this.retry = undefined;
    this.state = 'ended';
    this.queue = [];
  }

  private async reread(): Promise<void> {
    let read: number | null;
    try {
      read = await this.options.reread();
    } catch {
      this.running = undefined;
      if (this.state !== 'rereading') return;
      this.state = 'waiting';
      const delay = retryDelay(this.failures);
      this.failures += 1;
      this.retry = this.timers.setTimeout(() => {
        this.retry = undefined;
        void this.resync();
      }, delay);
      return;
    }
    this.running = undefined;
    if (this.state !== 'rereading') return;
    if (read === null) {
      this.stop();
      this.options.onEnded?.();
      return;
    }
    this.failures = 0;
    // A re-read never takes the phone back to an older version than events already gave it.
    if (read >= this.held) {
      this.held = read;
      // The read covers every event of its version.
      this.batchOpen = false;
    }
    this.state = 'live';
    this.drain();
    // `drain` may have found another gap and started a re-read.
    if (!this.resyncing) this.options.onResyncing?.(false);
  }

  private step(event: QueuedEvent): void {
    switch (versionStep(this.held, event.version, this.batchOpen)) {
      case 'stale':
        return;
      case 'apply':
        this.held = event.version;
        this.batchOpen = true;
        this.options.onEvent(event.type, event.envelope);
        return;
      case 'gap':
        this.enqueue(event);
        void this.resync();
    }
  }

  private enqueue(event: QueuedEvent): void {
    this.queue.push(event);
    if (this.queue.length > MAX_QUEUED_EVENTS) this.queue.shift();
  }

  /** Applies what arrived during the re-read, in version order, until the next gap. */
  private drain(): void {
    const pending = this.queue.sort((a, b) => a.version - b.version);
    this.queue = [];
    for (const [index, event] of pending.entries()) {
      if (this.state !== 'live') {
        for (const rest of pending.slice(index)) this.enqueue(rest);
        return;
      }
      this.step(event);
    }
  }
}

/** Where a live connection stands, for the screen and for browser tests. */
export type LiveStatus =
  /** Opening, or open again after a drop but not yet caught up. */
  | { state: 'connecting' }
  /** Open and caught up. */
  | { state: 'live' }
  /** Lost; Socket.IO is trying again, or the re-read before trying again runs. */
  | { state: 'reconnecting' }
  /** The server said no (`code`, one of `REALTIME_REFUSALS`); nothing is tried again by itself. */
  | { state: 'refused'; code: LiveRefusal }
  /** The phone is no longer at the table (session channel only). */
  | { state: 'ended' };

function refusalCode(error: unknown): LiveRefusal {
  const data = (error as { data?: { code?: unknown } } | undefined)?.data;
  return typeof data?.code === 'string' ? data.code : 'UNAVAILABLE';
}

export interface SessionChannelOptions extends Omit<SessionFeedOptions, 'onEnded' | 'onResyncing'> {
  onStatus?: (status: LiveStatus) => void;
}

export interface SessionChannel {
  readonly feed: SessionFeed;
  /** Connects again after a refusal (e.g. once a waiting person was let in). */
  retry(): void;
  /** Disconnects and stops; nothing more is applied. */
  close(): void;
}

/**
 * Opens a participant's socket (created with `createDinerSocket(apiUrl, { auth: { token } })`) and
 * keeps its session current (ADR-060):
 * - every connection re-reads the session, then applies events one version at a time;
 * - `presence.ping` every 25 s while connected (the connection itself counts as one);
 * - a drop by the server (token expiry, the 5-minute re-check, the person removed) re-reads over
 *   REST first and connects again only while the phone is still at the table;
 * - a refusal is reported and not retried: the caller acts on its code (`PARTICIPANT_PENDING`:
 *   poll `GET …/participants/me` and call `retry()` once let in; `DEVICE_REQUIRED`: register the
 *   device first).
 */
export function openSessionChannel(
  socket: DinerSocket,
  options: SessionChannelOptions,
): SessionChannel {
  const live = socket as unknown as ChannelSocket;
  const timers = options.timers ?? platformTimers;
  let closed = false;
  let ping: unknown;
  let status: LiveStatus['state'] | undefined;
  const report = (next: LiveStatus) => {
    // A refusal is always reported: its code may differ from the last one.
    if (closed || (next.state !== 'refused' && status === next.state)) return;
    status = next.state === 'refused' ? undefined : next.state;
    options.onStatus?.(next);
  };

  const stopPing = () => {
    if (ping !== undefined) timers.clearInterval(ping);
    ping = undefined;
  };

  const feed = new SessionFeed({
    ...options,
    timers,
    onEnded: () => {
      stopPing();
      report({ state: 'ended' });
      live.disconnect();
    },
    onResyncing: (resyncing) => {
      if (!resyncing && live.connected) report({ state: 'live' });
    },
  });

  const onConnect = () => {
    report({ state: 'connecting' });
    stopPing();
    ping = timers.setInterval(() => {
      if (live.connected) live.emit('presence.ping');
    }, LIVE_PRESENCE_PING_MS);
    void feed.resync().then(() => {
      if (live.connected && feed.active && !feed.resyncing) report({ state: 'live' });
    });
  };
  const onDisconnect = (reason: string) => {
    stopPing();
    if (closed || reason === CLIENT_DISCONNECT || !feed.active) return;
    report({ state: 'reconnecting' });
    if (reason !== SERVER_DISCONNECT) return; // Socket.IO tries again by itself.
    void feed.resync().then(() => {
      if (!closed && feed.active && !live.connected) live.connect();
    });
  };
  const onConnectError = (error: Error) => {
    if (closed) return;
    if (live.active) report({ state: 'reconnecting' });
    else report({ state: 'refused', code: refusalCode(error) });
  };
  const onAny = (type: string, envelope: unknown) => {
    if (!closed) feed.receive(type, envelope);
  };

  live.on('connect', onConnect);
  live.on('disconnect', onDisconnect);
  live.on('connect_error', onConnectError);
  live.onAny(onAny);
  report({ state: 'connecting' });
  live.connect();

  return {
    feed,
    retry() {
      if (closed || !feed.active || live.connected || live.active) return;
      report({ state: 'connecting' });
      live.connect();
    },
    close() {
      if (closed) return;
      closed = true;
      stopPing();
      feed.stop();
      live.off('connect', onConnect);
      live.off('disconnect', onDisconnect);
      live.off('connect_error', onConnectError);
      live.offAny(onAny);
      live.disconnect();
    },
  };
}

export interface StaffChannelOptions {
  /** Every event once, in arrival order; a staff screen refetches what it names. */
  onEvent: (type: string, envelope: EventEnvelope) => void;
  /**
   * Re-reads everything the screen shows: on every connection, and when a table's versions skip
   * one. Calls never overlap: one asked for while another runs follows it once.
   */
  resync: () => void | Promise<void>;
  onStatus?: (status: LiveStatus) => void;
  timers?: LiveTimers;
}

export interface StaffChannel {
  /** Connects again after a refusal. */
  retry(): void;
  close(): void;
}

/**
 * Opens a staff screen's socket (`createStaffSocket`, through the console's own address for a
 * tablet's PIN session) and keeps the screen current (ADR-060): re-read on every connection and on
 * a gap in any table's `sessionVersion`; a drop by the server (the 5-minute re-check) connects
 * again after a short wait, and the handshake then says whether the member may still listen.
 */
export function openStaffChannel(socket: StaffSocket, options: StaffChannelOptions): StaffChannel {
  const live = socket as unknown as ChannelSocket;
  const timers = options.timers ?? platformTimers;
  const seen = new SeenEvents();
  const versions = new Map<string, number>();
  let closed = false;
  let reconnect: unknown;
  let failures = 0;
  let resyncing: Promise<void> | undefined;
  let again = false;
  let status: LiveStatus['state'] | undefined;
  const report = (next: LiveStatus) => {
    if (closed || (next.state !== 'refused' && status === next.state)) return;
    status = next.state === 'refused' ? undefined : next.state;
    options.onStatus?.(next);
  };

  const resync = (): Promise<void> => {
    if (resyncing) {
      again = true;
      return resyncing;
    }
    // After a full re-read, every table's next event sets its version again.
    versions.clear();
    const run = (async () => {
      try {
        await options.resync();
      } catch {
        // The screen's own queries retry; the next connection or gap asks again.
      }
    })().finally(() => {
      resyncing = undefined;
      if (again && !closed) {
        again = false;
        void resync();
      }
    });
    resyncing = run;
    return run;
  };

  const onConnect = () => {
    failures = 0;
    report({ state: 'connecting' });
    void resync().then(() => {
      if (live.connected) report({ state: 'live' });
    });
  };
  const onDisconnect = (reason: string) => {
    if (closed || reason === CLIENT_DISCONNECT) return;
    report({ state: 'reconnecting' });
    if (reason !== SERVER_DISCONNECT) return;
    const delay = retryDelay(failures);
    failures += 1;
    reconnect = timers.setTimeout(() => {
      reconnect = undefined;
      if (!closed && !live.connected) live.connect();
    }, delay);
  };
  const onConnectError = (error: Error) => {
    if (closed) return;
    if (live.active) report({ state: 'reconnecting' });
    else report({ state: 'refused', code: refusalCode(error) });
  };
  const onAny = (type: string, envelope: unknown) => {
    if (closed || !seen.first(envelope)) return;
    const named = sessionVersionOf(envelope);
    if (named) {
      const held = versions.get(named.sessionId);
      versions.set(named.sessionId, Math.max(held ?? 0, named.version));
      if (held !== undefined) {
        // Staff versions come only from events, so one equal to the last is the same change's.
        const step = versionStep(held, named.version, true);
        if (step === 'stale') return;
        if (step === 'gap') void resync();
      }
    }
    options.onEvent(type, envelope as EventEnvelope);
  };

  live.on('connect', onConnect);
  live.on('disconnect', onDisconnect);
  live.on('connect_error', onConnectError);
  live.onAny(onAny);
  report({ state: 'connecting' });
  live.connect();

  return {
    retry() {
      if (closed || live.connected || live.active) return;
      report({ state: 'connecting' });
      live.connect();
    },
    close() {
      if (closed) return;
      closed = true;
      if (reconnect !== undefined) timers.clearTimeout(reconnect);
      live.off('connect', onConnect);
      live.off('disconnect', onDisconnect);
      live.off('connect_error', onConnectError);
      live.offAny(onAny);
      live.disconnect();
    },
  };
}
