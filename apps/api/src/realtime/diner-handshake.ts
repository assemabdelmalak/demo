import {
  dinerPublicHandshakeSchema,
  type DinerPublicHandshake,
  type RealtimeRefusal,
} from '@radd/shared';

import { readDinerDevice } from '../public/diner-device-cookie';

/** Connections one device may open in a minute: a phone reconnects a few times, not 30. */
export const DINER_SOCKET_LIMIT = { ttlMs: 60_000, limit: 30 } as const;

/** What the `/diner` handshake looks at: the browser's request, never anything else. */
export interface DinerHandshakeRequest {
  origin: string | undefined;
  cookie: string | undefined;
  auth: unknown;
}

export interface DinerHandshakeChecks {
  /** The diner site's origin: the only browser origin allowed. */
  dinerOrigin: string;
  deviceCookieSecret: string;
  /** False when the device opened too many connections lately (the limiter fails open). */
  allowDevice(deviceId: string): Promise<boolean>;
  /** True when the restaurant is live with a published menu; throws when it cannot tell. */
  isLiveRestaurant(restaurantId: string): Promise<boolean>;
}

export type DinerHandshakeResult =
  | { ok: true; deviceId: string; handshake: DinerPublicHandshake }
  | { ok: false; refusal: RealtimeRefusal };

/**
 * The `/diner` namespace's public handshake (ADR-053, API §7), cheapest check first so a stranger
 * costs no database read:
 * 1. A browser must be on the diner site. Without an `Origin` (a server, a test client) the
 *    cookie still has to be genuine, and SameSite=Lax keeps it off other sites' requests anyway.
 * 2. A genuine `rm_dev` cookie: the device is the actor for the limit, as on `/v1/public/*`.
 * 3. Exactly `{ restaurantId }`.
 * 4. At most 30 connections per device per minute.
 * 5. A live restaurant: the same read the public availability route answers from.
 */
export async function checkDinerHandshake(
  request: DinerHandshakeRequest,
  checks: DinerHandshakeChecks,
): Promise<DinerHandshakeResult> {
  if (request.origin !== undefined && request.origin !== checks.dinerOrigin) {
    return { ok: false, refusal: 'ORIGIN_NOT_ALLOWED' };
  }
  const deviceId = readDinerDevice(request.cookie, checks.deviceCookieSecret);
  if (!deviceId) return { ok: false, refusal: 'DEVICE_REQUIRED' };
  const parsed = dinerPublicHandshakeSchema.safeParse(request.auth);
  if (!parsed.success) return { ok: false, refusal: 'HANDSHAKE_INVALID' };
  if (!(await checks.allowDevice(deviceId))) return { ok: false, refusal: 'RATE_LIMITED' };
  try {
    if (!(await checks.isLiveRestaurant(parsed.data.restaurantId))) {
      return { ok: false, refusal: 'RESTAURANT_NOT_FOUND' };
    }
  } catch {
    return { ok: false, refusal: 'UNAVAILABLE' };
  }
  return { ok: true, deviceId, handshake: parsed.data };
}
