import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';

import {
  ANALYTICS_LIMITS,
  DomainError,
  encodeMenuEventRecord,
  MENU_EVENTS_STREAM,
  type MenuEventBatch,
  type MenuEventBatchResult,
  prepareMenuEvents,
} from '@radd/shared';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';
import { MenuEventScopes } from './menu-event-scopes';

/** A device's requests to the ingest route in a minute (API §8). */
export const EVENTS_INGEST_LIMIT = {
  ttlMs: 60_000,
  limit: ANALYTICS_LIMITS.requestsPerDevicePerMinute,
} as const;

/**
 * Adds a batch's events to its address's count for the current minute; returns the new count
 * and the seconds left in the window.
 * A fixed window is enough for a ceiling this coarse, and one counter per address costs a few
 * bytes where a log of events would cost one entry each.
 *
 * KEYS[1] the counter. ARGV[1] the events, ARGV[2] the window (s).
 */
const ADDRESS_COUNT_LUA = `
local count = redis.call('INCRBY', KEYS[1], ARGV[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
  ttl = tonumber(ARGV[2])
end
return { count, ttl }
`;

/** The window of `ANALYTICS_LIMITS.eventsPerAddressPerMinute`. */
const ADDRESS_WINDOW_SECONDS = 60;

/**
 * For each event: remember its key for a while and, only if it was not already remembered,
 * append it to the stream. One script, so a key is never kept for an event the stream did not
 * get, and a batch sent twice (a beacon and its retry) adds nothing the second time.
 *
 * KEYS[1] the stream; KEYS[2..n+1] the events' keys. ARGV[1] how long a key is kept (s),
 * ARGV[2] the stream's approximate length cap, ARGV[3..n+2] the records. Returns how many were
 * appended.
 */
const APPEND_LUA = `
local added = 0
for i = 2, #KEYS do
  if redis.call('SET', KEYS[i], '1', 'NX', 'EX', ARGV[1]) then
    redis.call('XADD', KEYS[1], 'MAXLEN', '~', ARGV[2], '*', '${MENU_EVENTS_STREAM.field}', ARGV[i + 1])
    added = added + 1
  end
end
return added
`;

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

/**
 * The ingest side of analytics (ADR-056, P3-T07.a). A batch from one device for one restaurant is
 * checked against the restaurant's current menu, and what is kept is appended to the Valkey
 * stream the worker's `events.flush` job inserts from. Nothing from the request but the checked
 * events reaches the stream: no address, no user agent, no headers.
 */
@Injectable()
export class MenuEventsService {
  private readonly logger = new Logger(MenuEventsService.name);
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly scopes: MenuEventScopes,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  /**
   * `429 RATE_LIMITED` past 10 requests a minute for the device, or past 3,000 kept events a
   * minute for the address (both fail open); `503 SERVICE_UNAVAILABLE` when Valkey cannot take
   * the events, so the phone keeps them and tries again later (each is still counted once).
   */
  async ingest(
    deviceId: string,
    clientIp: string,
    batch: MenuEventBatch,
    now = new Date(),
  ): Promise<MenuEventBatchResult> {
    const limit = await this.limiter.increment(
      `events:${deviceId}`,
      EVENTS_INGEST_LIMIT.ttlMs,
      EVENTS_INGEST_LIMIT.limit,
    );
    if (limit.isBlocked) {
      throw new DomainError('RATE_LIMITED', {
        detail: 'Too many analytics requests from this device',
        extensions: { retryAfter: limit.timeToBlockExpire },
      });
    }

    const scope = await this.scopes.get(batch.restaurantId, now.getTime());
    // A restaurant that is not live (or does not exist) keeps nothing, and says nothing more.
    if (!scope) return { accepted: 0 };
    const { events } = prepareMenuEvents(batch.events, { scope, deviceId, now });
    if (events.length === 0) return { accepted: 0 };
    await this.countForAddress(clientIp, events.length);

    try {
      const accepted = (await this.valkey.eval(
        APPEND_LUA,
        events.length + 1,
        MENU_EVENTS_STREAM.key,
        ...events.map((event) => event.dedupeKey),
        String(ANALYTICS_LIMITS.dedupeSeconds),
        String(MENU_EVENTS_STREAM.maxLength),
        ...events.map((event) => encodeMenuEventRecord(event.record)),
      )) as number;
      return { accepted };
    } catch (error) {
      this.logger.warn({ err: errorFields(error) }, 'could not append analytics events');
      throw new DomainError('SERVICE_UNAVAILABLE', { detail: 'Try again later' });
    }
  }

  /**
   * Counts the events against the address's minute; `429 RATE_LIMITED` once it is past the
   * ceiling. Keyed by the address's HMAC, never the address (ADR-016). Fails open, like the
   * other limiters: Valkey being unable to count is no reason to lose a diner's events.
   */
  private async countForAddress(clientIp: string, events: number): Promise<void> {
    const actor = actorKey({ kind: 'ip', id: clientIp }, this.env.ACTOR_HASH_SECRET);
    const key = `rl:events-address:${actor}`;
    let count: number;
    let retryAfter: number;
    try {
      [count, retryAfter] = (await this.valkey.eval(
        ADDRESS_COUNT_LUA,
        1,
        key,
        String(events),
        String(ADDRESS_WINDOW_SECONDS),
      )) as [number, number];
    } catch (error) {
      this.logger.warn({ err: errorFields(error) }, 'could not count analytics events by address');
      return;
    }
    if (count <= ANALYTICS_LIMITS.eventsPerAddressPerMinute) return;
    throw new DomainError('RATE_LIMITED', {
      detail: 'Too many analytics events from this address',
      extensions: { retryAfter: Math.max(1, retryAfter) },
    });
  }
}
