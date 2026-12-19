import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { JOINS_PER_DEVICE_PER_MINUTE } from '@radd/shared';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

export const JOIN_WINDOW_MS = 60_000;

export interface JoinDecision {
  allowed: boolean;
  /** Seconds until the device may join again, when refused. */
  retryAfter: number;
}

/**
 * Joins one device may make in a minute (API §8, ADR-059): five. A phone joins once per visit and
 * again only after a refresh or a lost cookie; the limit stops a script from walking a table's
 * code through the join flow. Keyed by the device, never the address (CLAUDE §3.7). Fails open
 * like every limiter (ADR-016).
 */
@Injectable()
export class JoinLimit {
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) valkey: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  async take(deviceId: string): Promise<JoinDecision> {
    const key = `join:${actorKey({ kind: 'device', id: deviceId }, this.env.ACTOR_HASH_SECRET)}`;
    const record = await this.limiter.increment(key, JOIN_WINDOW_MS, JOINS_PER_DEVICE_PER_MINUTE);
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }
}
