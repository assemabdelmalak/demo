import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { WAITER_CALL_INTERVAL_SECONDS, type WaiterCallType } from '@radd/shared';

import { type Actor, actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

/**
 * One call of each kind every 60 s (API §8, P4-T11, ADR-065): per person at the table, or per
 * phone for a call made without joining. Each kind counts on its own, so asking for water does not
 * stop the same person asking for the bill. Keyed by the participant or the device, never the
 * address (CLAUDE §3.7). Fails open like every limiter (ADR-016).
 */
@Injectable()
export class WaiterCallLimit {
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) valkey: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  async take(
    caller: Pick<Actor, 'id'> & { kind: 'participant' | 'device' },
    type: WaiterCallType,
  ): Promise<{ allowed: boolean; retryAfter: number }> {
    const key = `calls:${type}:${actorKey(caller, this.env.ACTOR_HASH_SECRET)}`;
    const record = await this.limiter.increment(key, WAITER_CALL_INTERVAL_SECONDS * 1000, 1);
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }
}
