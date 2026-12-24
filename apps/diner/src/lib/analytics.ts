/**
 * The phone's side of menu analytics (P3-T07.b, ADR-056): `track()` keeps each event, with an ID
 * made on the phone, in `localStorage` until it is handed to `navigator.sendBeacon`; the client
 * (`analytics.client.ts`) sends every 10 s and when the page is hidden. The API counts an event ID
 * once, so an event sent twice (two tabs, a resend after a reload) is still one event.
 *
 * Kept small on purpose: the menu's first JavaScript is over its budget (P3-T08), so this module
 * imports no schema library. Its event shapes follow `menuEventInputSchema` in
 * `@radd/shared/src/analytics.ts`; the unit tests check them against it.
 *
 * Pure, with the browser passed in, for unit tests.
 */

/**
 * What the menu reports (Phase 3), and a dish added to one's order (`add_to_cart`, P4-T05.b) and an
 * order sent (`send_round`, P4-T08.b), the table's bill opened (`bill_view`, P5-T02.b) and one's own
 * receipt opened from the table (`receipt_view`, P5-T04.b); the ID, time and language are added by
 * `track()`.
 */
export type MenuEventDetail =
  | { type: 'scan' }
  | { type: 'menu_view' }
  | { type: 'category_view'; categoryId: string }
  | { type: 'dish_view'; dishId: string }
  | { type: 'add_to_cart'; dishId: string }
  | { type: 'send_round' }
  | { type: 'waiter_call' }
  | { type: 'bill_view' }
  | { type: 'receipt_view' }
  | { type: 'search'; query: string; results: number }
  | {
      type: 'filter';
      diets: string[];
      avoid: string[];
      maxPrice: number | null;
      maxSpice: number | null;
    };

export type MenuEvent = MenuEventDetail & { id: string; occurredAt: string; locale?: string };

/** One kept event and the restaurant it is for (a batch names one restaurant). */
export interface StoredMenuEvent {
  restaurantId: string;
  event: MenuEvent;
}

export const ANALYTICS_SENDING = {
  /** How often the kept events are sent (ADR-056). */
  flushMs: 10_000,
  /** Events in one request: the API's limit (`ANALYTICS_LIMITS.batchMax`). */
  batchMax: 50,
  /**
   * Requests in any minute: one under the API's limit of 10 per device, which every tab of the
   * phone shares. Past it the events wait for the next send.
   */
  sendsPerMinute: 9,
  /** Events kept while they cannot be sent (offline); the oldest go first. */
  keepMax: 300,
  /** The API drops an event older than a day, so the phone does too. */
  maxAgeMs: 24 * 60 * 60 * 1000,
  /** The raw search as the API takes it (`ANALYTICS_LIMITS.rawQueryMax`). */
  rawQueryMax: 200,
} as const;

/** The `localStorage` key of the events not sent yet. */
export const ANALYTICS_STORAGE_KEY = 'radd:menu-events';

/** Where the phone keeps the events: `localStorage`, or nothing when it is refused (private mode). */
export interface AnalyticsStore {
  read(): string | null;
  write(value: string | null): void;
}

export interface AnalyticsBrowser {
  now(): number;
  uuid(): string;
  /** `null` when the browser refuses storage: the events then live in memory for the page. */
  store: AnalyticsStore | null;
  /** `navigator.sendBeacon`: true when the browser took the request to send. */
  send(url: string, body: string): boolean;
  /** False while the phone is known to be offline: a beacon then would only be lost. */
  canSend(): boolean;
}

const MINUTE_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStoredEvent(value: unknown): value is StoredMenuEvent {
  if (!isRecord(value) || typeof value.restaurantId !== 'string') return false;
  const { event } = value;
  return (
    isRecord(event) &&
    typeof event.id === 'string' &&
    typeof event.type === 'string' &&
    typeof event.occurredAt === 'string'
  );
}

/** What is kept, or nothing when it is missing or not ours (never thrown). */
export function parseStoredEvents(raw: string | null): StoredMenuEvent[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isStoredEvent) : [];
  } catch {
    return [];
  }
}

/** A UUID v4 from 16 random bytes, for browsers without `crypto.randomUUID` (plain http). */
export function uuidFromBytes(bytes: Uint8Array): string {
  const b = Array.from(bytes.subarray(0, 16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = b.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class MenuEventQueue {
  /** The events when the browser refuses storage. */
  private memory: StoredMenuEvent[] = [];
  /** When this page last sent, to stay under the API's limit. */
  private sentAt: number[] = [];

  constructor(
    private readonly browser: AnalyticsBrowser,
    /** `POST /v1/public/events` on the API's host. */
    private readonly endpoint: string,
  ) {}

  private load(): StoredMenuEvent[] {
    const { store } = this.browser;
    return store ? parseStoredEvents(store.read()) : this.memory;
  }

  private save(events: StoredMenuEvent[]): void {
    const { store } = this.browser;
    if (store) store.write(events.length > 0 ? JSON.stringify(events) : null);
    else this.memory = events;
  }

  /** Keeps one event for the next send. */
  track(restaurantId: string, detail: MenuEventDetail, locale?: string): void {
    const event: MenuEvent = {
      ...detail,
      ...(detail.type === 'search'
        ? { query: detail.query.slice(0, ANALYTICS_SENDING.rawQueryMax) }
        : {}),
      id: this.browser.uuid(),
      occurredAt: new Date(this.browser.now()).toISOString(),
      ...(locale ? { locale } : {}),
    };
    // Read again first: another tab of the same menu may have kept or sent events meanwhile.
    const kept = [...this.load(), { restaurantId, event }];
    this.save(kept.slice(-ANALYTICS_SENDING.keepMax));
  }

  /** How many events wait to be sent (for tests and the client). */
  get pending(): number {
    return this.load().length;
  }

  /**
   * Hands the kept events to the browser, at most 50 to a request and one restaurant each, while
   * the phone is online and under the request limit. What the browser takes is forgotten; the
   * rest waits for the next send. Returns how many events were handed over.
   */
  flush(): number {
    const now = this.browser.now();
    const fresh = this.load().filter((stored) => {
      const at = Date.parse(stored.event.occurredAt);
      return Number.isFinite(at) && now - at < ANALYTICS_SENDING.maxAgeMs;
    });
    if (fresh.length === 0 || !this.browser.canSend()) {
      this.save(fresh);
      return 0;
    }

    const byRestaurant = new Map<string, MenuEvent[]>();
    for (const { restaurantId, event } of fresh) {
      const list = byRestaurant.get(restaurantId) ?? [];
      list.push(event);
      byRestaurant.set(restaurantId, list);
    }

    const sent = new Set<string>();
    this.sentAt = this.sentAt.filter((at) => now - at < MINUTE_MS);
    sending: for (const [restaurantId, events] of byRestaurant) {
      for (let start = 0; start < events.length; start += ANALYTICS_SENDING.batchMax) {
        if (this.sentAt.length >= ANALYTICS_SENDING.sendsPerMinute) break sending;
        const batch = events.slice(start, start + ANALYTICS_SENDING.batchMax);
        const body = JSON.stringify({ restaurantId, events: batch });
        // False: the browser would not take it (its beacon queue is full); try again later.
        if (!this.browser.send(this.endpoint, body)) break sending;
        this.sentAt.push(now);
        for (const event of batch) sent.add(event.id);
      }
    }

    // Read again: events kept by another tab while this one was sending stay.
    const latest = this.browser.store ? this.load() : fresh;
    this.save(
      latest.filter(
        (stored) =>
          !sent.has(stored.event.id) &&
          now - Date.parse(stored.event.occurredAt) < ANALYTICS_SENDING.maxAgeMs,
      ),
    );
    return sent.size;
  }
}
