import { type components } from '@radd/api-client';

import { minutesSince } from './floor';

/**
 * The kitchen display's rules (P4-T10, ADR-064; UX §7): which orders a station sees, where a tap
 * takes a dish, how the timers colour, and which events mean something changed. Pure, so the
 * screen and the tests read them the same way.
 */

export type KitchenBoard = components['schemas']['KitchenBoardDto'];
export type KitchenTicket = KitchenBoard['tickets'][number];
export type KitchenLine = KitchenTicket['lines'][number];
export type KitchenStation = KitchenBoard['stations'][number];
export type KitchenStatus = KitchenLine['status'];

/** An order waiting this long turns amber (same as `KITCHEN_AMBER_MINUTES` in the API's rules). */
export const KITCHEN_AMBER_MINUTES = 8;
/** And red. */
export const KITCHEN_RED_MINUTES = 15;
/** Where each kitchen tablet keeps the station it shows; every station unless one was picked. */
export const KITCHEN_STATION_KEY = 'radd.kitchen.station';

export type TimerTone = 'normal' | 'amber' | 'red';

export function timerTone(acceptedAt: string, now: number): TimerTone {
  const minutes = minutesSince(acceptedAt, now);
  if (minutes >= KITCHEN_RED_MINUTES) return 'red';
  if (minutes >= KITCHEN_AMBER_MINUTES) return 'amber';
  return 'normal';
}

/** Where a tap takes a dish: accepted → preparing → ready. A ready dish waits for the floor. */
export function nextStatus(status: KitchenStatus): KitchenStatus | null {
  if (status === 'accepted') return 'preparing';
  if (status === 'preparing') return 'ready';
  return null;
}

/** Where "Undo" takes it: one step back. */
export function previousStatus(status: KitchenStatus): KitchenStatus | null {
  if (status === 'ready') return 'preparing';
  if (status === 'preparing') return 'accepted';
  return null;
}

/**
 * The orders a station sees, each with only its dishes; orders with none are left out. `null`
 * is every station, dishes with no station included.
 */
export function ticketsForStation(
  board: Pick<KitchenBoard, 'tickets'>,
  stationId: string | null,
): KitchenTicket[] {
  if (stationId === null) return board.tickets;
  const tickets: KitchenTicket[] = [];
  for (const ticket of board.tickets) {
    const lines = ticket.lines.filter((line) => line.kitchenStationId === stationId);
    if (lines.length > 0) tickets.push({ ...ticket, lines });
  }
  return tickets;
}

/** The station the tablet picked, if it is still one of the restaurant's; else every station. */
export function pickedStation(
  stations: readonly Pick<KitchenStation, 'id'>[],
  stored: string | null,
): string | null {
  return stored && stations.some((station) => station.id === stored) ? stored : null;
}

/** Every dish on the order is ready: it waits for the floor. */
export function ticketReady(ticket: Pick<KitchenTicket, 'lines'>): boolean {
  return ticket.lines.every((line) => line.status === 'ready');
}

/** "Bump order" has something to do: a dish still accepted or preparing. */
export function canBump(ticket: Pick<KitchenTicket, 'lines'>): boolean {
  return ticket.lines.some((line) => line.status !== 'ready');
}

/**
 * Whether an event brings the kitchen a new order: an order sent straight there (`round.submitted`
 * already `accepted`) or one staff accepted (`round.decided` that is not turned down).
 */
export function isNewKitchenOrder(type: string, payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const status = (payload as { round?: { status?: unknown } }).round?.status;
  if (type === 'round.submitted') return status === 'accepted';
  if (type === 'round.decided') return status === 'accepted' || status === 'partially_accepted';
  return false;
}

/** The events that change what the kitchen shows; it reads the board again on each. */
export const KITCHEN_EVENTS: ReadonlySet<string> = new Set([
  'round.submitted',
  'round.decided',
  'item.upserted',
  'item.removed',
  'session.transferred',
  'session.updated',
  // A table closed (P4-T12): its tickets leave the board.
  'session.closed',
]);

export function readStation(storage: Pick<Storage, 'getItem'> | undefined): string | null {
  try {
    return storage?.getItem(KITCHEN_STATION_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeStation(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined,
  stationId: string | null,
): void {
  try {
    if (stationId === null) storage?.removeItem(KITCHEN_STATION_KEY);
    else storage?.setItem(KITCHEN_STATION_KEY, stationId);
  } catch {
    // A private window may refuse; the filter still works for this visit.
  }
}
