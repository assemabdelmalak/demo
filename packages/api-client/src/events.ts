import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';

/**
 * Every realtime event shares this envelope (API §7): the same shape as `realtimeEnvelopeSchema`
 * in `@radd/shared`, which the outbox emits (ADR-028). `eventId` is the outbox row's ID, so a
 * listener drops an event delivered twice.
 */
export interface EventEnvelope<TType extends string = string, TPayload = Record<string, unknown>> {
  eventId: string;
  type: TType;
  aggregate: { type: string; id: string };
  occurredAt: string;
  payload: TPayload;
}

/** The public room's events (P3-T09, ADR-053). */
interface PublicEvents {
  'menu.availability_changed': (
    event: EventEnvelope<
      'menu.availability_changed',
      { itemIds: string[]; optionIds: string[]; available: boolean }
    >,
  ) => void;
  'menu.published': (event: EventEnvelope<'menu.published', { version: number }>) => void;
  'restaurant.settings_changed': (
    event: EventEnvelope<
      'restaurant.settings_changed',
      { restaurantId: string; fields: 'lbpRate'[]; lbpRate: number }
    >,
  ) => void;
}

/**
 * What every session event carries (GROUP_ORDERING §9): apply `sessionVersion` = last + 1, ignore
 * older ones, and re-read `GET …/state` on a gap.
 */
export interface SessionEventBase {
  sessionId: string;
  sessionVersion: number;
  at: string;
}

/** A person at the table, as `participantViewSchema` in `@radd/shared` describes them. */
export interface ParticipantView {
  id: string;
  displayName: string;
  color: string;
  emoji: string | null;
  role: 'host' | 'guest';
  status: 'active' | 'left' | 'removed' | 'pending_approval';
  isReady: boolean;
  locale: string;
  joinedAt: string;
  addedByStaff: boolean;
}

/** A name in each language the menu has, as the line keeps it. */
type LocalizedName = Partial<Record<'en' | 'ar' | 'fr', string>>;

/** One line of the table's order, as `sessionItemViewSchema` in `@radd/shared` describes it. */
export interface SessionItemView {
  id: string;
  participantId: string;
  menuItemId: string;
  variantId: string | null;
  quantity: number;
  optionIds: string[];
  removedIngredientIds: string[];
  note: string | null;
  unitPriceMinor: number;
  optionsPriceMinor: number;
  lineTotalMinor: number;
  name: LocalizedName;
  variantName: LocalizedName | null;
  optionsSnapshot: {
    optionId: string;
    groupId: string;
    name: LocalizedName;
    priceDeltaMinor: number;
  }[];
  removedIngredients: { ingredientId: string; name: LocalizedName }[];
  status:
    | 'draft'
    | 'pending_approval'
    | 'accepted'
    | 'preparing'
    | 'ready'
    | 'served'
    | 'rejected'
    | 'voided'
    | 'removed';
  roundId: string | null;
  shares: { participantId: string; weight: number }[];
  flags: ('unavailable' | 'price_changed')[];
  /** The total before a send re-priced the line, until it is confirmed (P4-T08.a); else null. */
  priceChangedFromMinor: number | null;
  /** Why staff did not accept the line; null unless it is `rejected`. */
  rejectionReason: string | null;
}

/** A round as `sessionRoundViewSchema` in `@radd/shared` describes it. */
export interface SessionRoundView {
  id: string;
  number: number;
  status: 'pending_approval' | 'accepted' | 'partially_accepted' | 'rejected';
  submittedAt: string;
  /** Who sent it (P4-T08.c); null when staff sent it for the table. */
  submittedByParticipantId: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
}

/** A waiter call as `sessionWaiterCallViewSchema` in `@radd/shared` describes it (P4-T11). */
export interface SessionWaiterCallView {
  id: string;
  type: 'call_waiter' | 'request_bill' | 'water' | 'allergy_help' | 'other';
  status: 'open' | 'acknowledged' | 'resolved' | 'cancelled';
  /** Who called; null for a call made for the table without a person. */
  participantId: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
}

/** A payment as `payment.recorded` says it (P5-T03.a): who it paid for, never the reference. */
export interface PaymentEventView {
  id: string;
  method: 'cash_usd' | 'cash_lbp' | 'card' | 'whish' | 'omt' | 'bank_transfer' | 'other';
  /** What it paid of the bill, in the restaurant's currency, without any tip. */
  amountMinor: number;
  allocations: { participantId: string; amountMinor: number }[];
  payerParticipantId: string | null;
  recordedAt: string;
}

/** The bill's totals as `sessionBillSummarySchema` in `@radd/shared` describes them (P5-T02.a). */
export interface SessionBillSummary {
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  currency: string;
}

type ParticipantEvent<T extends string> = (
  event: EventEnvelope<T, SessionEventBase & { participant: ParticipantView }>,
) => void;

/** The session room's events (ADR-059, ADR-060), heard by the table and by the floor. */
interface SessionEvents {
  'session.updated': (
    event: EventEnvelope<
      'session.updated',
      SessionEventBase & {
        status: 'open' | 'bill_requested' | 'closed' | 'abandoned';
        isLocked: boolean;
        hostParticipantId: string | null;
      }
    >,
  ) => void;
  'participant.joined': ParticipantEvent<'participant.joined'>;
  'participant.updated': ParticipantEvent<'participant.updated'>;
  'participant.join_requested': ParticipantEvent<'participant.join_requested'>;
  'participant.left': (
    event: EventEnvelope<
      'participant.left',
      SessionEventBase & {
        participant: ParticipantView;
        reason: 'left' | 'removed' | 'denied' | 'timed_out';
      }
    >,
  ) => void;
  /** A line added, changed or moved (P4-T05.a): the whole line, to replace by `id`. */
  'item.upserted': (
    event: EventEnvelope<'item.upserted', SessionEventBase & { item: SessionItemView }>,
  ) => void;
  /** A draft taken off the order. */
  'item.removed': (
    event: EventEnvelope<'item.removed', SessionEventBase & { itemId: string }>,
  ) => void;
  /** A round was sent (P4-T08.a): the round and its lines as they are now. */
  'round.submitted': (
    event: EventEnvelope<
      'round.submitted',
      SessionEventBase & { round: SessionRoundView; items: SessionItemView[] }
    >,
  ) => void;
  /** Staff accepted a round, some of its lines or none (P4-T09.a): the round and its lines. */
  'round.decided': (
    event: EventEnvelope<
      'round.decided',
      SessionEventBase & { round: SessionRoundView; items: SessionItemView[] }
    >,
  ) => void;
  /** A waiter call was made, staff are on the way, or it is done (P4-T11, ADR-065). */
  'waiter_call.updated': (
    event: EventEnvelope<'waiter_call.updated', SessionEventBase & { call: SessionWaiterCallView }>,
  ) => void;
  /**
   * The table ended (P4-T12, ADR-065): staff closed it or it sat idle; the phone shows the
   * thank-you screen. Also heard by the kitchen, whose tickets for the table go.
   */
  'session.closed': (
    event: EventEnvelope<
      'session.closed',
      SessionEventBase & { status: 'closed' | 'abandoned'; receiptUrls: string[] }
    >,
  ) => void;
  /**
   * Something on the bill changed (P5-T02.a, ADR-070): its totals now, null while nothing is on
   * it. An open bill reads itself again. A phone at a table where each orders on its own hears
   * only its own totals.
   */
  'bill.updated': (
    event: EventEnvelope<
      'bill.updated',
      SessionEventBase & {
        summary: SessionBillSummary | null;
        splitMode: 'by_person' | 'equal' | 'custom';
        lbpRateSnapshot: number | null;
      }
    >,
  ) => void;
  /** Staff took a payment (P5-T03.a); its `bill.updated` follows. Never a reference or a tip. */
  'payment.recorded': (
    event: EventEnvelope<'payment.recorded', SessionEventBase & { payment: PaymentEventView }>,
  ) => void;
  /** A manager voided a payment (P5-T03.a). */
  'payment.voided': (
    event: EventEnvelope<'payment.voided', SessionEventBase & { payment: PaymentEventView }>,
  ) => void;
}

/**
 * Server → client events per namespace; payloads are described by `REALTIME_EVENT_PAYLOADS` in
 * `@radd/shared`. A phone with only `{ restaurantId }` hears the public events; with its
 * participant token, its table's session events too (ADR-060).
 */
export type DinerServerEvents = PublicEvents & SessionEvents;

/** A participant's phone may say it is still there, every 25 s; nothing else is listened to. */
export interface DinerClientEvents {
  'presence.ping': () => void;
}

/** Menu imports of the organisation (P6-T02.b, ADR-077), heard by owners and managers. */
interface ImportEvents {
  /** Pages were read or given up: read the import again for which ones. */
  'import.progress': (
    event: EventEnvelope<
      'import.progress',
      {
        importId: string;
        restaurantId: string;
        stage: 'reading' | 'merging';
        pagesDone: number;
        pagesTotal: number;
      }
    >,
  ) => void;
  /** The import ended without a draft. */
  'import.failed': (
    event: EventEnvelope<
      'import.failed',
      {
        importId: string;
        restaurantId: string;
        reason:
          | 'ai_off'
          | 'ai_not_set_up'
          | 'ai_limit_reached'
          | 'ai_unavailable'
          | 'no_page_read'
          | 'no_dishes'
          | 'internal';
      }
    >,
  ) => void;
  /** There is a draft to review, or a page of it was read again: read the draft. */
  'import.ready': (
    event: EventEnvelope<
      'import.ready',
      { importId: string; restaurantId: string; version: number }
    >,
  ) => void;
}

/** The floor's staff room: every table's session events, and tables opening; and menu imports. */
export type StaffServerEvents = SessionEvents &
  ImportEvents & {
    'session.opened': (
      event: EventEnvelope<'session.opened', SessionEventBase & { tableId: string }>,
    ) => void;
    /** A table asked for its bill (P5-T02.a); `participantId` is null when staff asked. */
    'bill.requested': (
      event: EventEnvelope<
        'bill.requested',
        SessionEventBase & { tableId: string; participantId: string | null }
      >,
    ) => void;
    'restaurant.settings_changed': PublicEvents['restaurant.settings_changed'];
    /** A dish or option switched off or back on: the floor flags waiting lines again (P4-T09.a). */
    'menu.availability_changed': PublicEvents['menu.availability_changed'];
  };
/* eslint-disable @typescript-eslint/no-generated-empty-object-type -- the console sends nothing */
export type StaffClientEvents = Record<never, never>;
/* eslint-enable @typescript-eslint/no-generated-empty-object-type */

export type DinerSocket = Socket<DinerServerEvents, DinerClientEvents>;
export type StaffSocket = Socket<StaffServerEvents, StaffClientEvents>;

type Namespace = '/diner' | '/staff';

function connect(
  baseUrl: string,
  namespace: Namespace,
  options: Partial<ManagerOptions & SocketOptions>,
) {
  return io(new URL(namespace, baseUrl).toString(), {
    withCredentials: true,
    // Polling first keeps the connection alive on networks that block WebSocket upgrades.
    transports: ['polling', 'websocket'],
    autoConnect: false,
    ...options,
  });
}

export function createDinerSocket(
  baseUrl: string,
  options: Partial<ManagerOptions & SocketOptions> = {},
): DinerSocket {
  return connect(baseUrl, '/diner', options);
}

export function createStaffSocket(
  baseUrl: string,
  options: Partial<ManagerOptions & SocketOptions> = {},
): StaffSocket {
  return connect(baseUrl, '/staff', options);
}
