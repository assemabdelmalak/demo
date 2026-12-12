import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

/**
 * New device IDs one address may be given in a minute (security review of Phase 3, M1); the limit
 * itself is `DINER_NEW_DEVICES_PER_MINUTE` (30 unless the browser tests raise it). Every
 * genuine `rm_dev` cookie is its own rate-limit actor on `/v1/public/*`, so without this a caller
 * could take a fresh cookie, and with it a fresh 300-a-minute bucket and analytics allowance,
 * once per request. A dining room's phones arrive over minutes, and a phone that already has a
 * cookie never counts here; a phone refused one still loads the menu (live updates fall back to
 * polling and its analytics wait for the next visit).
 */
export const NEW_DEVICE_WINDOW_MS = 60_000;

export interface NewDeviceDecision {
  allowed: boolean;
  /** Seconds until the address may be given another one, when refused. */
  retryAfter: number;
}

/** The per-address count of new device IDs, in Valkey; fails open like every limiter (ADR-016). */
@Injectable()
export class NewDeviceLimit {
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) valkey: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  async take(clientIp: string): Promise<NewDeviceDecision> {
    // Keyed by the address's HMAC, never the address itself (ADR-016).
    const key = `new-device:${actorKey({ kind: 'ip', id: clientIp }, this.env.ACTOR_HASH_SECRET)}`;
    const record = await this.limiter.increment(
      key,
      NEW_DEVICE_WINDOW_MS,
      this.env.DINER_NEW_DEVICES_PER_MINUTE,
    );
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }
}
