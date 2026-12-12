/**
 * Whether the phone is offline, for the offline banner and the live menu (P3-T06, ADR-055).
 *
 * `navigator.onLine` says when the phone has no network at all, but not when it has one that goes
 * nowhere (a captive Wi-Fi, a dead mobile signal). So the phone also asks the diner's own
 * `/healthz` (the heartbeat): on start, when the browser says the network came or went, when the
 * page comes back into view, when the live connection drops, and every 10 s while offline.
 *
 * A page shown from its saved copy (`<html data-saved-at>`, set by the service worker) starts as
 * "not yet known to be online": it is re-read from the server only once a heartbeat answers, so a
 * phone with no real connection never reloads in a loop.
 *
 * Pure, with the browser passed in, for unit tests; `connectivity.client.ts` wires it up.
 */

export type ConnectivityStatus = 'unknown' | 'online' | 'offline';

export interface ConnectivityState {
  status: ConnectivityStatus;
  /** When the page shown was saved, if it came from the saved copy (ISO 8601); else null. */
  savedAt: string | null;
  /** When the page was first shown (ms since 1970): what "saved" means for a page that went offline. */
  shownAt: number;
}

export const CONNECTIVITY_TIMING = {
  /** A heartbeat slower than this counts as offline: the network goes nowhere useful. */
  pingTimeoutMs: 4_000,
  /** While offline, the heartbeat repeats this often, to notice the connection coming back. */
  offlinePollMs: 10_000,
} as const;

export interface ConnectivityBrowser {
  onLine(): boolean;
  /** Asks the server; true when it answered in time. */
  ping(timeoutMs: number): Promise<boolean>;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export class ConnectivityMonitor {
  private state: ConnectivityState;
  private readonly listeners = new Set<() => void>();
  private poll: unknown;
  private checking: Promise<void> | null = null;

  constructor(
    private readonly browser: ConnectivityBrowser,
    initial: { savedAt: string | null; shownAt: number },
  ) {
    this.state = {
      status: browser.onLine() ? 'unknown' : 'offline',
      savedAt: initial.savedAt,
      shownAt: initial.shownAt,
    };
  }

  get current(): ConnectivityState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Whether the page may ask the server for itself again. Never while offline: Next would load
   * the address as a whole page, and the phone would show the browser's own error. A saved copy
   * waits until a heartbeat has answered.
   */
  canRefresh(): boolean {
    if (this.state.status === 'online') return true;
    return this.state.status === 'unknown' && this.state.savedAt === null && this.browser.onLine();
  }

  /** Whether the page shows its saved copy and the server can now give the current one. */
  needsFreshCopy(): boolean {
    return this.state.savedAt !== null && this.state.status === 'online';
  }

  /** The page was re-read from the server: it no longer shows a saved copy. */
  markFresh(): void {
    if (this.state.savedAt !== null) this.set({ savedAt: null });
  }

  /** The browser lost its network (`offline` event). */
  wentOffline(): void {
    this.set({ status: 'offline' });
    this.schedule();
  }

  /** Something suggests the network changed: check now (deduplicated). */
  check(): Promise<void> {
    this.checking ??= this.run().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  dispose(): void {
    if (this.poll !== undefined) this.browser.clearTimeout(this.poll);
    this.poll = undefined;
    this.listeners.clear();
  }

  private async run(): Promise<void> {
    const online = this.browser.onLine()
      ? await this.browser.ping(CONNECTIVITY_TIMING.pingTimeoutMs)
      : false;
    this.set({ status: online ? 'online' : 'offline' });
    this.schedule();
  }

  private schedule(): void {
    if (this.poll !== undefined) this.browser.clearTimeout(this.poll);
    this.poll = undefined;
    if (this.state.status !== 'offline') return;
    this.poll = this.browser.setTimeout(() => {
      this.poll = undefined;
      void this.check();
    }, CONNECTIVITY_TIMING.offlinePollMs);
  }

  private set(change: Partial<ConnectivityState>): void {
    const next = { ...this.state, ...change };
    if (next.status === this.state.status && next.savedAt === this.state.savedAt) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
