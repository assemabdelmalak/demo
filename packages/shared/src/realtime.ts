import { z } from 'zod';

import {
  IMPORT_FAILURES,
  IMPORT_STAGES,
  PAYMENT_METHODS,
  SESSION_STATUSES,
  SPLIT_MODES,
} from './enums.js';
import {
  PARTICIPANT_EXIT_REASONS,
  participantViewSchema,
  sessionBillSummarySchema,
  sessionItemViewSchema,
  sessionRoundViewSchema,
  sessionWaiterCallViewSchema,
} from './sessions.js';

// Realtime notifications (ARCHITECTURE §8, ADR-028). Postgres is the source of truth: an event
// only tells a client that something changed; the client then reads the REST snapshot. Delivery
// is at least once, so listeners de-duplicate by `eventId`. The API's Socket.IO gateway delivers
// the restaurant's public room to diners since P3-T09 (ADR-053); participants, session rooms and
// the `/staff` namespace arrive in P4-T03.

/** Socket.IO namespaces: diners authenticate with a participant token, staff with a session. */
export const REALTIME_NAMESPACES = ['/diner', '/staff'] as const;
export type RealtimeNamespace = (typeof REALTIME_NAMESPACES)[number];

/**
 * What a phone sends to open the `/diner` namespace for a restaurant's public room (ADR-053).
 * The device is not in it: it comes from the `rm_dev` cookie the handshake carries, which a script
 * cannot read (API §2). P4 adds the participant token as a second shape.
 */
export const dinerPublicHandshakeSchema = z.strictObject({ restaurantId: z.uuid() });
export type DinerPublicHandshake = z.infer<typeof dinerPublicHandshakeSchema>;

/**
 * What a phone that joined a table sends to `/diner` (ADR-060): the participant token from the join
 * answer. It counts only with the same phone's `rm_dev` cookie, like on the REST routes, and joins
 * the session's room and the restaurant's public room.
 */
export const dinerParticipantHandshakeSchema = z.strictObject({
  token: z.string().min(1).max(1_000),
});
export type DinerParticipantHandshake = z.infer<typeof dinerParticipantHandshakeSchema>;

/**
 * What the console sends to `/staff` (ADR-060): the restaurant whose rooms it wants. Who is asking
 * comes from the session cookie (and, for a shared tablet, its device cookie), never from here.
 */
export const staffHandshakeSchema = z.strictObject({ restaurantId: z.uuid() });
export type StaffHandshake = z.infer<typeof staffHandshakeSchema>;

/** How often a participant's phone says it is still there (`presence.ping`, GROUP_ORDERING §9). */
export const PRESENCE_PING_INTERVAL_MS = 25_000;
/** A participant counts as online for this long after their last ping. */
export const PRESENCE_ONLINE_MS = 60_000;

/**
 * Why the gateway refused a connection, in the `connect_error`'s `data.code`. A refused socket
 * does not reconnect by itself; the phone then re-reads the menu on a timer instead.
 */
export const REALTIME_REFUSALS = [
  /** A browser on another site. */
  'ORIGIN_NOT_ALLOWED',
  /** No genuine `rm_dev` cookie: the phone must ask `POST /v1/public/devices` first. */
  'DEVICE_REQUIRED',
  /** The handshake is not one of the namespace's shapes. */
  'HANDSHAKE_INVALID',
  /** No live restaurant has this ID (on `/staff`: none the caller is a member of). */
  'RESTAURANT_NOT_FOUND',
  /** Too many connections from this device in the last minute. */
  'RATE_LIMITED',
  /** The check could not be made (the database is unreachable); trying later may work. */
  'UNAVAILABLE',
  // Since P4-T03.a (ADR-060), appended so the earlier codes keep their meaning:
  /** `/diner`: the token is not genuine, has expired, or was given to another phone. */
  'PARTICIPANT_TOKEN_REQUIRED',
  /** `/diner`: the person still waits for the host's yes; the phone asks again once let in. */
  'PARTICIPANT_PENDING',
  /** `/diner`: the person left, was removed or turned away. */
  'PARTICIPANT_NOT_ACTIVE',
  /** `/diner`: the table's session has ended. */
  'SESSION_CLOSED',
  /** `/staff`: nobody is signed in (or a tablet's PIN session came without its device cookie). */
  'UNAUTHENTICATED',
  /** `/staff`: a member of the restaurant whose role sees neither the floor nor the kitchen. */
  'FORBIDDEN',
] as const;
export type RealtimeRefusal = (typeof REALTIME_REFUSALS)[number];

/** Room names, built only here so producers and the gateway agree on them. */
export const realtimeRooms = {
  session: (sessionId: string) => `session:${sessionId}`,
  /**
   * One person's phones (P4-T08.c, ADR-067): at a table where each phone orders on its own, their
   * lines and rounds go here instead of to the session's room.
   */
  participant: (participantId: string) => `participant:${participantId}`,
  restaurantPublic: (restaurantId: string) => `restaurant:${restaurantId}:public`,
  restaurantStaff: (restaurantId: string) => `restaurant:${restaurantId}:staff`,
  restaurantKitchen: (restaurantId: string) => `restaurant:${restaurantId}:kitchen`,
  organizationImports: (organizationId: string) => `org:${organizationId}:imports`,
} as const;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * Which namespaces each kind of room lives in. A staff or kitchen room is never emitted on the
 * diner namespace, so a diner socket could not receive its events even if it joined a room of
 * that name.
 */
const ROOM_NAMESPACES: readonly { pattern: RegExp; namespaces: readonly RealtimeNamespace[] }[] = [
  { pattern: new RegExp(`^session:${UUID}$`), namespaces: ['/diner', '/staff'] },
  { pattern: new RegExp(`^participant:${UUID}$`), namespaces: ['/diner'] },
  { pattern: new RegExp(`^restaurant:${UUID}:public$`), namespaces: ['/diner'] },
  { pattern: new RegExp(`^restaurant:${UUID}:(staff|kitchen)$`), namespaces: ['/staff'] },
  { pattern: new RegExp(`^org:${UUID}:imports$`), namespaces: ['/staff'] },
];

/** The namespaces a room is emitted on; undefined for a name that is not a known room. */
export function namespacesForRoom(room: string): readonly RealtimeNamespace[] | undefined {
  return ROOM_NAMESPACES.find(({ pattern }) => pattern.test(room))?.namespaces;
}

export const realtimeRoomSchema = z
  .string()
  .max(100)
  .refine((room) => namespacesForRoom(room) !== undefined, { error: 'Unknown realtime room' });

/** Dotted lower-case names, e.g. `session.updated`; never one of Socket.IO's reserved events. */
export const realtimeEventTypeSchema = z
  .string()
  .max(100)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'Event types look like `session.updated`');

/** Notifications stay small: clients fetch the state itself from the REST snapshot. */
export const MAX_REALTIME_PAYLOAD_BYTES = 8_192;

const payloadSchema = z
  .record(z.string(), z.unknown())
  .refine((payload) => JSON.stringify(payload).length <= MAX_REALTIME_PAYLOAD_BYTES, {
    error: `Payload over ${String(MAX_REALTIME_PAYLOAD_BYTES)} bytes`,
  });

// ── Event payloads ──────────────────────────────────────────────────────────────────────────
// One schema per event type, so producers and (from P4) listeners agree on the payload. A payload
// says what changed, never the state itself beyond a small value the listener shows at once.

/**
 * `restaurant.settings_changed` on the restaurant's public and staff rooms. Today only the
 * exchange rate sends it (ADR-037): other settings reach diners with the next published menu.
 */
export const restaurantSettingsChangedPayloadSchema = z.strictObject({
  restaurantId: z.uuid(),
  /** Which settings changed; a listener refetches what shows them. */
  fields: z.array(z.enum(['lbpRate'])).min(1),
  /** The new LBP per 1 USD, already public in the availability payload. */
  lbpRate: z.number().int().positive(),
});
export type RestaurantSettingsChangedPayload = z.infer<
  typeof restaurantSettingsChangedPayloadSchema
>;

/**
 * `menu.published` on the restaurant's public and staff rooms (ADR-041): a new version is live.
 * Diners refetch the pointer and the version; other console screens show the new number.
 */
export const menuPublishedPayloadSchema = z.strictObject({
  version: z.number().int().min(1),
});
export type MenuPublishedPayload = z.infer<typeof menuPublishedPayloadSchema>;

/** IDs one `menu.availability_changed` event names at most, so it stays under the size cap. */
export const MAX_AVAILABILITY_EVENT_IDS = 100;

/**
 * `menu.availability_changed` on the restaurant's public and staff rooms (ADR-042): dishes or
 * options were switched off ("86") or back on. The listener refetches `/availability`; the IDs
 * let a screen grey a dish out at once. A change of more than 100 rows sends several events.
 */
export const menuAvailabilityChangedPayloadSchema = z
  .strictObject({
    itemIds: z.array(z.uuid()),
    optionIds: z.array(z.uuid()),
    /** The new state of every row named: `false` for sold out. */
    available: z.boolean(),
  })
  .refine(
    (payload) =>
      payload.itemIds.length + payload.optionIds.length >= 1 &&
      payload.itemIds.length + payload.optionIds.length <= MAX_AVAILABILITY_EVENT_IDS,
    { error: `Name 1 to ${String(MAX_AVAILABILITY_EVENT_IDS)} dishes and options` },
  );
export type MenuAvailabilityChangedPayload = z.infer<typeof menuAvailabilityChangedPayloadSchema>;

/** One change of availability as events: dishes first, then options, 100 IDs per event. */
export function menuAvailabilityChangedPayloads(change: {
  itemIds: readonly string[];
  optionIds: readonly string[];
  available: boolean;
}): MenuAvailabilityChangedPayload[] {
  const named = [
    ...change.itemIds.map((id) => ({ kind: 'item' as const, id })),
    ...change.optionIds.map((id) => ({ kind: 'option' as const, id })),
  ];
  const payloads: MenuAvailabilityChangedPayload[] = [];
  for (let start = 0; start < named.length; start += MAX_AVAILABILITY_EVENT_IDS) {
    const chunk = named.slice(start, start + MAX_AVAILABILITY_EVENT_IDS);
    payloads.push(
      menuAvailabilityChangedPayloadSchema.parse({
        itemIds: chunk.filter((entry) => entry.kind === 'item').map((entry) => entry.id),
        optionIds: chunk.filter((entry) => entry.kind === 'option').map((entry) => entry.id),
        available: change.available,
      }),
    );
  }
  return payloads;
}

// ── Session events (GROUP_ORDERING §9, ADR-059) ─────────────────────────────────────────────
// Every one names its session and the session's version after the change, so a listener applies
// `version + 1`, ignores older ones and re-reads the state on a gap. They go to the session's room
// and the restaurant's staff room. P4-T03.a lets phones and tablets into those rooms.

const sessionEventBase = {
  sessionId: z.uuid(),
  /** `table_sessions.version` after this change. */
  sessionVersion: z.int().min(1),
  at: z.iso.datetime(),
};

/** `session.opened` (staff room): the first person joined a table that had no live session. */
export const sessionOpenedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  tableId: z.uuid(),
});
export type SessionOpenedPayload = z.infer<typeof sessionOpenedPayloadSchema>;

/** `session.updated`: the session's status, lock or host changed. */
export const sessionUpdatedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  status: z.enum(SESSION_STATUSES),
  isLocked: z.boolean(),
  hostParticipantId: z.uuid().nullable(),
});
export type SessionUpdatedPayload = z.infer<typeof sessionUpdatedPayloadSchema>;

/**
 * `session.transferred` (P4-T09.b, GROUP_ORDERING E14): staff moved the whole party to another
 * table; the session, its people and lines carry on there.
 */
export const sessionTransferredPayloadSchema = z.strictObject({
  ...sessionEventBase,
  fromTableId: z.uuid(),
  tableId: z.uuid(),
  tableLabel: z.string(),
});
export type SessionTransferredPayload = z.infer<typeof sessionTransferredPayloadSchema>;

/**
 * `participant.joined` (someone is in), `participant.updated` (renamed, ready, new emoji or
 * language, became host) and `participant.join_requested` (waiting for the host's or staff's yes
 * on a locked table).
 */
export const participantPayloadSchema = z.strictObject({
  ...sessionEventBase,
  participant: participantViewSchema,
});
export type ParticipantPayload = z.infer<typeof participantPayloadSchema>;

/** `participant.left`: left, removed, turned away, or not answered in time. */
export const participantLeftPayloadSchema = z.strictObject({
  ...sessionEventBase,
  participant: participantViewSchema,
  reason: z.enum(PARTICIPANT_EXIT_REASONS),
});
export type ParticipantLeftPayload = z.infer<typeof participantLeftPayloadSchema>;

/** `item.upserted`: a line was added or changed (edit, move; later share and status). */
export const itemUpsertedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  item: sessionItemViewSchema,
});
export type ItemUpsertedPayload = z.infer<typeof itemUpsertedPayloadSchema>;

/** `item.removed`: a draft was taken off the order. */
export const itemRemovedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  itemId: z.uuid(),
});
export type ItemRemovedPayload = z.infer<typeof itemRemovedPayloadSchema>;

/**
 * `round.submitted` (P4-T08.a, ADR-063): a round was sent; `round.decided` (P4-T09.a): staff
 * accepted or turned it down. Both carry the round and its lines as they are now, so every phone
 * and the floor show the lines' new status without a re-read (ADR-061). A round sent straight to
 * the kitchen (`diner_direct`) also goes to the kitchen room.
 */
export const roundPayloadSchema = z.strictObject({
  ...sessionEventBase,
  round: sessionRoundViewSchema,
  items: z.array(sessionItemViewSchema),
});
export type RoundPayload = z.infer<typeof roundPayloadSchema>;

/**
 * `waiter_call.updated` (P4-T11, ADR-065): a call was made, staff are on the way, or it is done.
 * To the caller's table (only the caller at a table of phones on their own) and staff.
 */
export const waiterCallUpdatedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  call: sessionWaiterCallViewSchema,
});
export type WaiterCallUpdatedPayload = z.infer<typeof waiterCallUpdatedPayloadSchema>;

/**
 * `session.closed` (P4-T12, ADR-065; GROUP_ORDERING §3.1, E15): staff closed the table (`closed`)
 * or the worker let an idle one go (`abandoned`). To the table, staff and the kitchen; each phone
 * shows the thank-you screen and its token answers `410 SESSION_CLOSED` from now on.
 *
 * `receiptUrls` (P5-T04.a, ADR-073) holds the receipt link of the one person the event goes to,
 * when they have a receipt: a link opens for whoever holds it, so nobody gets another's, and staff
 * and the kitchen get none.
 */
export const sessionClosedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  status: z.enum(['closed', 'abandoned']),
  receiptUrls: z.array(z.string()).max(20),
});
export type SessionClosedPayload = z.infer<typeof sessionClosedPayloadSchema>;

/**
 * `bill.requested` (staff room, P5-T02.a, ADR-070): the table asked for its bill, or staff asked
 * for it (`participantId` null). The phones hear the new status in `session.updated`.
 */
export const billRequestedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  tableId: z.uuid(),
  participantId: z.uuid().nullable(),
});
export type BillRequestedPayload = z.infer<typeof billRequestedPayloadSchema>;

/**
 * `bill.updated` (P5-T02.a, ADR-070; GROUP_ORDERING §9): something on the bill changed (a dish, its
 * split, a discount, a payment, a note, the rate). It carries the totals the state shows; an open
 * bill reads itself again. To the table and staff; at a table where each phone orders on its own,
 * each person's room gets that person's own totals and staff the table's (ADR-067).
 */
export const billUpdatedPayloadSchema = z.strictObject({
  ...sessionEventBase,
  summary: sessionBillSummarySchema.nullable(),
  splitMode: z.enum(SPLIT_MODES),
  lbpRateSnapshot: z.int().positive().nullable(),
});
export type BillUpdatedPayload = z.infer<typeof billUpdatedPayloadSchema>;

/**
 * `payment.recorded` and `payment.voided` (P5-T03.a, ADR-072; GROUP_ORDERING §9): staff took a
 * payment, or a manager voided one. To the table and staff; where each phone orders on its own,
 * to staff alone (ADR-067). It says who it paid for; the tip, the cash that changed hands, the
 * reference and the reason stay with staff. `bill.updated` follows with the new totals.
 */
export const paymentPayloadSchema = z.strictObject({
  ...sessionEventBase,
  payment: z.strictObject({
    id: z.uuid(),
    method: z.enum(PAYMENT_METHODS),
    amountMinor: z.int(),
    allocations: z.array(z.strictObject({ participantId: z.uuid(), amountMinor: z.int() })),
    payerParticipantId: z.uuid().nullable(),
    recordedAt: z.iso.datetime(),
  }),
});
export type PaymentPayload = z.infer<typeof paymentPayloadSchema>;

/**
 * `import.progress` (imports room, P6-T02.b, ADR-077): pages of a menu import were read or given
 * up. The import page reads the import again for which ones, and never waits for an event alone.
 */
export const importProgressPayloadSchema = z.strictObject({
  importId: z.uuid(),
  restaurantId: z.uuid(),
  stage: z.enum(IMPORT_STAGES),
  pagesDone: z.int().min(0),
  pagesTotal: z.int().min(1),
});
export type ImportProgressPayload = z.infer<typeof importProgressPayloadSchema>;

/** `import.failed` (imports room, P6-T02.b): the import ended without a draft. */
export const importFailedPayloadSchema = z.strictObject({
  importId: z.uuid(),
  restaurantId: z.uuid(),
  reason: z.enum(IMPORT_FAILURES),
});
export type ImportFailedPayload = z.infer<typeof importFailedPayloadSchema>;

/** `import.ready` (imports room, P6-T02.c, ADR-078): there is a draft to review. */
export const importReadyPayloadSchema = z.strictObject({
  importId: z.uuid(),
  restaurantId: z.uuid(),
  version: z.int().min(1),
});
export type ImportReadyPayload = z.infer<typeof importReadyPayloadSchema>;

/** Every event type and its payload schema. Append-only, like the error codes. */
export const REALTIME_EVENT_PAYLOADS = {
  'restaurant.settings_changed': restaurantSettingsChangedPayloadSchema,
  'menu.published': menuPublishedPayloadSchema,
  'menu.availability_changed': menuAvailabilityChangedPayloadSchema,
  'session.opened': sessionOpenedPayloadSchema,
  'session.updated': sessionUpdatedPayloadSchema,
  'session.transferred': sessionTransferredPayloadSchema,
  'participant.joined': participantPayloadSchema,
  'participant.updated': participantPayloadSchema,
  'participant.join_requested': participantPayloadSchema,
  'participant.left': participantLeftPayloadSchema,
  'item.upserted': itemUpsertedPayloadSchema,
  'item.removed': itemRemovedPayloadSchema,
  'round.submitted': roundPayloadSchema,
  'round.decided': roundPayloadSchema,
  'waiter_call.updated': waiterCallUpdatedPayloadSchema,
  'session.closed': sessionClosedPayloadSchema,
  'bill.requested': billRequestedPayloadSchema,
  'bill.updated': billUpdatedPayloadSchema,
  'payment.recorded': paymentPayloadSchema,
  'payment.voided': paymentPayloadSchema,
  'import.progress': importProgressPayloadSchema,
  'import.failed': importFailedPayloadSchema,
  'import.ready': importReadyPayloadSchema,
} as const;
export type RealtimeEventType = keyof typeof REALTIME_EVENT_PAYLOADS;

/** What a mutation puts in the outbox, in the same transaction as the change. */
export const outboxEventInputSchema = z.strictObject({
  type: realtimeEventTypeSchema,
  aggregate: z.strictObject({
    type: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .max(50),
    id: z.uuid(),
  }),
  rooms: z.array(realtimeRoomSchema).min(1).max(10),
  payload: payloadSchema,
});
export type OutboxEventInput = z.input<typeof outboxEventInputSchema>;

/** What every listener receives, on every room the event names. */
export const realtimeEnvelopeSchema = z.strictObject({
  /** The outbox row's ID: the same event re-emitted by the worker has the same one. */
  eventId: z.string().regex(/^\d+$/),
  type: realtimeEventTypeSchema,
  aggregate: z.strictObject({ type: z.string(), id: z.uuid() }),
  occurredAt: z.iso.datetime(),
  payload: z.record(z.string(), z.unknown()),
});
export type RealtimeEnvelope = z.infer<typeof realtimeEnvelopeSchema>;

export interface RealtimeEvent {
  rooms: readonly string[];
  envelope: RealtimeEnvelope;
}

/** A stored outbox event, as the API's fast path and the worker both emit it. */
export interface StoredOutboxEvent {
  id: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  rooms: readonly string[];
  createdAt: Date;
}

export function realtimeEventFromOutbox(row: StoredOutboxEvent): RealtimeEvent {
  return {
    rooms: row.rooms,
    envelope: {
      eventId: row.id,
      type: row.type,
      aggregate: { type: row.aggregateType, id: row.aggregateId },
      occurredAt: row.createdAt.toISOString(),
      payload: row.payload,
    },
  };
}
