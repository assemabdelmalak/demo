import { type RealtimeEventType } from '@radd/shared';

/**
 * Keeping an open menu current (P3-T09, ADR-053). The page is server-rendered from the live
 * availability answer through `menuAvailability`, so the phone never patches what it shows from
 * an event: an event only says "something changed", and the phone asks the server to render the
 * page again (`router.refresh()`), which reads the answer, the rate and the current version, and
 * runs every rule (a required choice that ran out included) exactly as on the first load. The
 * open dish sheet, the scroll position and the chosen options stay as they are.
 *
 * Pure, with the clock and timers passed in, for unit tests.
 */

/** The events of the restaurant's public room that change what the menu shows. */
export const LIVE_MENU_EVENTS: ReadonlySet<string> = new Set<RealtimeEventType>([
  'menu.availability_changed',
  'restaurant.settings_changed',
  'menu.published',
]);

export const LIVE_MENU_TIMING = {
  /**
   * Events closer together than this make one refresh: a change of more than 100 dishes comes as
   * several events, and a publish sends its own right after an 86 list.
   */
  debounceMs: 250,
  /** Without a live connection (refused, or reconnecting), the page re-reads this often. */
  fallbackMs: 15_000,
  /** Coming back to the page after at least this long re-reads it: the phone may have slept. */
  staleAfterHiddenMs: 5_000,
  /** A first connection this long after the page was rendered re-reads it, for what it missed. */
  lateConnectMs: 5_000,
} as const;

/** How many event IDs are remembered to drop the same event delivered twice (ADR-028). */
const SEEN_LIMIT = 200;

export interface LiveMenuClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Decides when the page is rendered again. It never refreshes more than once per debounce window,
 * and drops events it has already seen.
 */
export class LiveMenuRefresher {
  private readonly seen: string[] = [];
  private pending: unknown;
  private hiddenAt: number | null = null;
  private connectedBefore = false;

  constructor(
    private readonly refresh: () => void,
    private readonly clock: LiveMenuClock,
    private readonly renderedAt: number = clock.now(),
  ) {}

  /** An event from the public room. Returns whether it will cause a refresh. */
  event(type: string, envelope: unknown): boolean {
    if (!LIVE_MENU_EVENTS.has(type)) return false;
    const eventId =
      typeof envelope === 'object' && envelope !== null && 'eventId' in envelope
        ? String(envelope.eventId)
        : undefined;
    if (eventId !== undefined) {
      if (this.seen.includes(eventId)) return false;
      this.seen.push(eventId);
      if (this.seen.length > SEEN_LIMIT) this.seen.shift();
    }
    this.schedule();
    return true;
  }

  /**
   * The socket connected. A reconnection may have missed events, and so may a first connection
   * made long after the page was rendered; either re-reads the page.
   */
  connected(): void {
    const first = !this.connectedBefore;
    this.connectedBefore = true;
    if (!first || this.clock.now() - this.renderedAt >= LIVE_MENU_TIMING.lateConnectMs) {
      this.schedule();
    }
  }

  /** The page was hidden (another app, the screen locked) or shown again. */
  visibility(visible: boolean): void {
    if (!visible) {
      this.hiddenAt = this.clock.now();
      return;
    }
    const hiddenAt = this.hiddenAt;
    this.hiddenAt = null;
    if (hiddenAt !== null && this.clock.now() - hiddenAt >= LIVE_MENU_TIMING.staleAfterHiddenMs) {
      this.schedule();
    }
  }

  /** The fallback timer fired: re-read unless the page is hidden. */
  tick(): void {
    if (this.hiddenAt === null) this.schedule();
  }

  dispose(): void {
    if (this.pending !== undefined) this.clock.clearTimeout(this.pending);
    this.pending = undefined;
  }

  private schedule(): void {
    if (this.pending !== undefined) return;
    this.pending = this.clock.setTimeout(() => {
      this.pending = undefined;
      this.refresh();
    }, LIVE_MENU_TIMING.debounceMs);
  }
}
