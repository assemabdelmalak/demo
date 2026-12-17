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

/**
 * Server → client events per namespace. `/diner` carries the restaurant's public room since
 * P3-T09 (ADR-053); P4-T03 adds the session events and the `/staff` namespace's. Payloads are
 * described by `REALTIME_EVENT_PAYLOADS` in `@radd/shared`.
 */
export interface DinerServerEvents {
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
/* eslint-disable @typescript-eslint/no-generated-empty-object-type -- empty until P4-T03 adds events */
export type DinerClientEvents = Record<never, never>;
export type StaffServerEvents = Record<never, (event: EventEnvelope) => void>;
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
