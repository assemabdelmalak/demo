import { z } from 'zod';

import { ALLERGEN_CODES } from './enums.js';
import { LOCALES } from './i18n.js';
import { FILTER_DIETS, FILTER_SPICE_LEVELS } from './search/filters.js';
import { tokenize } from './search/normalize.js';

/**
 * Anonymous analytics events (ADR-056, P3-T07, DATA_MODEL `menu_events`): what diners scan, view,
 * search and filter, kept for the insights of Phase 8.
 *
 * The phone sends batches to `POST /v1/public/events`; the API checks each event against the
 * restaurant's published menu and appends what it keeps to a Valkey stream; the worker's
 * `events.flush` job inserts the stream into `menu_events`. Nothing personal is kept: no address,
 * no user agent, no free text except a search's normalised words (capped, long numbers dropped),
 * and the device only as the signed cookie's random ID.
 */

/** Every type `menu_events.type` holds (DATA_MODEL). */
export const MENU_EVENT_TYPES = [
  'scan',
  'menu_view',
  'category_view',
  'dish_view',
  'search',
  'filter',
  'add_to_cart',
  'send_round',
  'chat_open',
  'chat_message',
  'waiter_call',
  'bill_view',
  'receipt_view',
] as const;
export type MenuEventType = (typeof MENU_EVENT_TYPES)[number];

/** What Phase 3's diner sends (P3-T07.b); the rest are sent by the phases that build them. */
export const PHASE_3_EVENT_TYPES = [
  'scan',
  'menu_view',
  'category_view',
  'dish_view',
  'search',
  'filter',
] as const satisfies readonly MenuEventType[];

/** Types of later phases: accepted with the common fields and an optional dish only, for now. */
const LATER_EVENT_TYPES = [
  'add_to_cart',
  'send_round',
  'chat_open',
  'chat_message',
  'waiter_call',
  'bill_view',
  'receipt_view',
] as const satisfies readonly MenuEventType[];

export const ANALYTICS_LIMITS = {
  /** Events in one request (API §3). */
  batchMax: 50,
  /** Requests per device per minute (API §8). */
  requestsPerDevicePerMinute: 10,
  /**
   * Events kept from one address in a minute, whatever devices it holds (security review of
   * Phase 3, M2): every kept event is remembered for `dedupeSeconds` and becomes a row, so this
   * bounds what one address can make the store keep. A full dining room on one Wi-Fi sends a
   * small part of it.
   */
  eventsPerAddressPerMinute: 3_000,
  /** A search as typed, before normalising; longer is not a dish name. */
  rawQueryMax: 200,
  /** The stored, normalised search. */
  queryMaxLength: 64,
  queryMaxWords: 8,
  /** A word with more digits than this (a phone number, a code) is never stored. */
  queryMaxDigitsPerWord: 4,
  /** An event older than this when it arrives is dropped (a phone offline for days). */
  maxAgeMs: 24 * 60 * 60 * 1000,
  /** A phone's clock may run this far ahead; the event is stored at the arrival time instead. */
  maxClockAheadMs: 5 * 60 * 1000,
  /** How long an event ID, or a device's scan of a restaurant on a day, is remembered. */
  dedupeSeconds: 2 * 24 * 60 * 60,
} as const;

const common = {
  /** Chosen by the phone when the event happens, so a batch sent twice is counted once. */
  id: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  locale: z.enum(LOCALES).optional(),
};

const filterChoiceSchema = {
  diets: z.array(z.enum(FILTER_DIETS)).max(FILTER_DIETS.length),
  avoid: z.array(z.enum(ALLERGEN_CODES)).max(ALLERGEN_CODES.length),
  maxPrice: z.int().min(0).max(1_000_000_000).nullable(),
  maxSpice: z.literal([...FILTER_SPICE_LEVELS]).nullable(),
};

/** One event as the phone sends it. Every shape is strict: an unknown field drops the event. */
export const menuEventInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...common, type: z.literal('scan') }),
  z.strictObject({ ...common, type: z.literal('menu_view') }),
  z.strictObject({ ...common, type: z.literal('category_view'), categoryId: z.uuid() }),
  z.strictObject({ ...common, type: z.literal('dish_view'), dishId: z.uuid() }),
  z.strictObject({
    ...common,
    type: z.literal('search'),
    /** What the diner typed once they stopped typing; the API normalises it again. */
    query: z.string().max(ANALYTICS_LIMITS.rawQueryMax),
    /** How many dishes it found. */
    results: z.int().min(0).max(100_000),
  }),
  z.strictObject({ ...common, type: z.literal('filter'), ...filterChoiceSchema }),
  z.strictObject({ ...common, type: z.enum(LATER_EVENT_TYPES), dishId: z.uuid().optional() }),
]);
export type MenuEventInput = z.infer<typeof menuEventInputSchema>;

/**
 * The request body. The envelope is strict; the events are checked one by one, so one event a
 * newer phone sends that this API does not know yet drops that event, not the batch.
 */
export const menuEventBatchSchema = z.strictObject({
  restaurantId: z.uuid(),
  events: z.array(z.unknown()).min(1).max(ANALYTICS_LIMITS.batchMax),
});
export type MenuEventBatch = z.infer<typeof menuEventBatchSchema>;

export const menuEventBatchResultSchema = z.object({
  /** Events kept; the rest were not valid, not on this menu, too old or already counted. */
  accepted: z.int().min(0),
});
export type MenuEventBatchResult = z.infer<typeof menuEventBatchResultSchema>;

/** One row on its way to `menu_events`: what the API appends to the stream and the worker reads. */
export const menuEventRecordSchema = z.strictObject({
  organizationId: z.uuid(),
  restaurantId: z.uuid(),
  deviceId: z.uuid(),
  type: z.enum(MENU_EVENT_TYPES),
  dishId: z.uuid().nullable(),
  categoryId: z.uuid().nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  locale: z.enum(LOCALES).nullable(),
  occurredAt: z.iso.datetime(),
});
export type MenuEventRecord = z.infer<typeof menuEventRecordSchema>;

/** The Valkey stream between the API and the worker (ARCHITECTURE §5 `events.flush`). */
export const MENU_EVENTS_STREAM = {
  key: 'analytics:menu-events',
  group: 'events-flush',
  /** The one field of an entry: the record as JSON. */
  field: 'e',
  /**
   * Upper bound while the worker is away (about a day of a busy pilot). Trimmed approximately,
   * oldest first: analytics may lose the oldest events, Valkey's memory is never at risk.
   */
  maxLength: 200_000,
  /** Prefix of the keys that remember an event ID or a day's scan for `dedupeSeconds`. */
  seenPrefix: 'analytics:seen:',
} as const;

export function encodeMenuEventRecord(record: MenuEventRecord): string {
  return JSON.stringify(record);
}

/** A stream entry's record, or undefined when it is not one (never thrown: the worker drops it). */
export function decodeMenuEventRecord(value: string | undefined): MenuEventRecord | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed = menuEventRecordSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A search as it is stored: the normalised words (AI_ARCHITECTURE §B10), at most 8 and 64
 * characters, without any word that carries more than 4 digits (a phone number or a code is not a
 * dish). Undefined when nothing is left.
 */
export function analyticsSearchQuery(raw: string): string | undefined {
  const words: string[] = [];
  let length = 0;
  for (const token of tokenize(raw)) {
    if (words.length >= ANALYTICS_LIMITS.queryMaxWords) break;
    const digits = token.norm.replace(/\D/gu, '').length;
    if (digits > ANALYTICS_LIMITS.queryMaxDigitsPerWord) continue;
    const added = (words.length > 0 ? 1 : 0) + token.norm.length;
    if (length + added > ANALYTICS_LIMITS.queryMaxLength) break;
    words.push(token.norm);
    length += added;
  }
  return words.length > 0 ? words.join(' ') : undefined;
}

/** What the published menu allows an event to name (the restaurant's current version). */
export interface MenuEventScope {
  organizationId: string;
  restaurantId: string;
  /** The restaurant's IANA time zone: a scan counts once per device per local day. */
  timezone: string;
  dishIds: ReadonlySet<string>;
  categoryIds: ReadonlySet<string>;
}

/** An event the API keeps, and the key that makes it count once. */
export interface PreparedMenuEvent {
  dedupeKey: string;
  record: MenuEventRecord;
}

export interface PreparedMenuEvents {
  events: PreparedMenuEvent[];
  dropped: number;
}

/** `YYYY-MM-DD` on the restaurant's clock. */
function localDay(at: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

function payloadOf(event: MenuEventInput): Record<string, unknown> | null | 'drop' {
  if (event.type === 'search') {
    const query = analyticsSearchQuery(event.query);
    return query === undefined ? 'drop' : { query, results: event.results };
  }
  if (event.type === 'filter') {
    return {
      diets: event.diets,
      avoid: event.avoid,
      maxPrice: event.maxPrice,
      maxSpice: event.maxSpice,
    };
  }
  return null;
}

/**
 * The events of one batch that may be stored (pure, ADR-056): valid, naming only dishes and
 * categories of the restaurant's current menu, not older than a day. A clock running ahead is
 * set back to the arrival time. Each kept event carries the key that counts it once: its own ID,
 * or for a scan the device, restaurant and local day (one scan per device per restaurant per day).
 */
export function prepareMenuEvents(
  inputs: readonly unknown[],
  context: { scope: MenuEventScope; deviceId: string; now: Date },
): PreparedMenuEvents {
  const { scope, deviceId, now } = context;
  const events: PreparedMenuEvent[] = [];
  let dropped = 0;
  for (const input of inputs) {
    const parsed = menuEventInputSchema.safeParse(input);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const event = parsed.data;
    const dishId = 'dishId' in event && event.dishId !== undefined ? event.dishId : null;
    const categoryId = 'categoryId' in event ? event.categoryId : null;
    const sent = new Date(event.occurredAt);
    const age = now.getTime() - sent.getTime();
    const payload = payloadOf(event);
    if (
      (dishId !== null && !scope.dishIds.has(dishId)) ||
      (categoryId !== null && !scope.categoryIds.has(categoryId)) ||
      age > ANALYTICS_LIMITS.maxAgeMs ||
      age < -ANALYTICS_LIMITS.maxClockAheadMs ||
      payload === 'drop'
    ) {
      dropped += 1;
      continue;
    }
    const occurredAt = age < 0 ? now : sent;
    const dedupeKey =
      event.type === 'scan'
        ? `${MENU_EVENTS_STREAM.seenPrefix}scan:${scope.restaurantId}:${deviceId}:${localDay(occurredAt, scope.timezone)}`
        : `${MENU_EVENTS_STREAM.seenPrefix}event:${deviceId}:${event.id.toLowerCase()}`;
    events.push({
      dedupeKey,
      record: {
        organizationId: scope.organizationId,
        restaurantId: scope.restaurantId,
        deviceId,
        type: event.type,
        dishId,
        categoryId,
        payload,
        locale: event.locale ?? null,
        occurredAt: occurredAt.toISOString(),
      },
    });
  }
  return { events, dropped };
}
