import { z } from 'zod';

import { localizedTextViewSchema } from '../dto/restaurants.js';
import { type SessionItemStatus } from '../enums.js';
import { sessionItemViewSchema, sessionViewSchema } from '../sessions.js';

/**
 * The kitchen display (P4-T10, ADR-064; GROUP_ORDERING §3.2; UX §7): the dishes staff accepted,
 * by order in the time they were accepted, a station filter, a tap that moves a dish from
 * accepted to preparing to ready, "Bump order" for the rest, timers that turn amber at 8 and red
 * at 15 minutes, and the floor marking a ready dish served. The rules are pure, so the API, the
 * kitchen screen and the floor read them the same way.
 */

/** The statuses a dish has while it is in the kitchen: on the display until it is served. */
export const KITCHEN_STATUSES = ['accepted', 'preparing', 'ready'] as const;
export type KitchenStatus = (typeof KITCHEN_STATUSES)[number];

/** An order waiting this long turns amber on the display (UX §7). */
export const KITCHEN_AMBER_MINUTES = 8;
/** An order waiting this long turns red. */
export const KITCHEN_RED_MINUTES = 15;

export function isKitchenStatus(status: string): status is KitchenStatus {
  return (KITCHEN_STATUSES as readonly string[]).includes(status);
}

/** Where a tap on a dish takes it: accepted → preparing → ready; a ready dish waits for the floor. */
export function nextKitchenStatus(status: KitchenStatus): KitchenStatus | null {
  if (status === 'accepted') return 'preparing';
  if (status === 'preparing') return 'ready';
  return null;
}

/** Where "Undo" takes it: one step back (a tap on the wrong dish). */
export function previousKitchenStatus(status: KitchenStatus): KitchenStatus | null {
  if (status === 'ready') return 'preparing';
  if (status === 'preparing') return 'accepted';
  return null;
}

/**
 * Whether the kitchen may move a dish from `from` to `to`: between the kitchen's own statuses,
 * forwards or back (an undo), never to the same one. Served is the floor's (`serve`); voids are
 * staff's (P4-T09.b).
 */
export function kitchenMoveAllowed(from: SessionItemStatus, to: SessionItemStatus): boolean {
  return isKitchenStatus(from) && isKitchenStatus(to) && from !== to;
}

export type KitchenTimerTone = 'normal' | 'amber' | 'red';

/** The order's timer colour, from the minutes since it was accepted. */
export function kitchenTimerTone(minutes: number): KitchenTimerTone {
  if (minutes >= KITCHEN_RED_MINUTES) return 'red';
  if (minutes >= KITCHEN_AMBER_MINUTES) return 'amber';
  return 'normal';
}

// ── Bodies ──────────────────────────────────────────────────────────────────────────────────

/**
 * `POST /v1/restaurants/{rid}/session-items/{id}/kitchen-status`: the dish's new status and the
 * one the tablet saw. Another tablet or the floor may have moved it meanwhile: then the move is
 * `409 ITEM_STATUS_CHANGED` with the status it has now, and nothing changes.
 */
export const kitchenStatusBodySchema = z
  .strictObject({
    from: z.enum(KITCHEN_STATUSES),
    to: z.enum(KITCHEN_STATUSES),
  })
  .refine((body) => body.from !== body.to, { path: ['to'], error: 'A different status' });
export type KitchenStatusBody = z.infer<typeof kitchenStatusBodySchema>;

/**
 * `POST /v1/restaurants/{rid}/rounds/{id}/bump`: every dish of the order still accepted or
 * preparing becomes ready; with `stationId`, only that station's dishes (what the filtered display
 * shows).
 */
export const bumpRoundBodySchema = z.strictObject({
  stationId: z.uuid().nullable().optional(),
});
export type BumpRoundBody = z.infer<typeof bumpRoundBodySchema>;

/** `GET /v1/restaurants/{rid}/kitchen?stationId=`: one station's dishes, or every dish. */
export const kitchenQuerySchema = z.strictObject({
  stationId: z.uuid().optional(),
});
export type KitchenQuery = z.infer<typeof kitchenQuerySchema>;

// ── The board (`GET /v1/restaurants/{rid}/kitchen`) ────────────────────────────────────────────

/** A dish as the kitchen reads it: what to make, for whom, at which station. No prices. */
export const kitchenLineSchema = sessionItemViewSchema
  .pick({
    id: true,
    participantId: true,
    name: true,
    variantName: true,
    quantity: true,
    optionsSnapshot: true,
    removedIngredients: true,
    note: true,
  })
  .extend({
    status: z.enum(KITCHEN_STATUSES),
    statusChangedAt: z.iso.datetime().nullable(),
    /** The person whose dish it is, small on the ticket ("Rami"). */
    personName: z.string(),
    personColor: z.string(),
    /** The dish's station when it was ordered, else its category's; null when it has none. */
    kitchenStationId: z.uuid().nullable(),
  });
export type KitchenLine = z.infer<typeof kitchenLineSchema>;

/** One order in the kitchen: a round with its table and the dishes still on the display. */
export const kitchenTicketSchema = z.object({
  roundId: z.uuid(),
  roundNumber: z.int().min(1),
  sessionId: z.uuid(),
  tableId: z.uuid(),
  tableLabel: z.string(),
  /** When staff accepted it (or when it was sent, for an order that went straight there). */
  acceptedAt: z.iso.datetime(),
  /** Staff's word for the kitchen when they accepted it. */
  kitchenNote: z.string().nullable(),
  lines: z.array(kitchenLineSchema).min(1),
});
export type KitchenTicket = z.infer<typeof kitchenTicketSchema>;

export const kitchenBoardStationSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
});
export type KitchenBoardStation = z.infer<typeof kitchenBoardStationSchema>;

export const kitchenBoardSchema = z.object({
  /** When the server read it, so the timers start from the server's clock. */
  at: z.iso.datetime(),
  /** The restaurant's stations in their order, for the filter. */
  stations: z.array(kitchenBoardStationSchema),
  /** Oldest accepted first. */
  tickets: z.array(kitchenTicketSchema),
});
export type KitchenBoard = z.infer<typeof kitchenBoardSchema>;

/** What a dish's move or its serving answers: the dish as it is now and the session's version. */
export const kitchenLineResultSchema = z.object({
  session: sessionViewSchema,
  item: sessionItemViewSchema,
});
export type KitchenLineResult = z.infer<typeof kitchenLineResultSchema>;

/** What "Bump order" answers: the dishes it made ready. */
export const bumpRoundResultSchema = z.object({
  session: sessionViewSchema,
  items: z.array(sessionItemViewSchema),
});
export type BumpRoundResult = z.infer<typeof bumpRoundResultSchema>;

/**
 * The board as one station sees it: each order with only that station's dishes, orders with none
 * left out. `null` is every station (dishes with no station included).
 */
export function boardForStation(board: KitchenBoard, stationId: string | null): KitchenTicket[] {
  if (stationId === null) return board.tickets;
  const tickets: KitchenTicket[] = [];
  for (const ticket of board.tickets) {
    const lines = ticket.lines.filter((line) => line.kitchenStationId === stationId);
    if (lines.length > 0) tickets.push({ ...ticket, lines });
  }
  return tickets;
}

/** Everything on the ticket is ready: the order waits for the floor. */
export function ticketReady(ticket: Pick<KitchenTicket, 'lines'>): boolean {
  return ticket.lines.every((line) => line.status === 'ready');
}
