import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { ROUND_SEND_INTERVAL_SECONDS } from '@radd/shared';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

/**
 * One send per person every 10 s (API §8, ADR-063). Taken only when a round is about to be made,
 * so a send turned back for a price change or a sold-out dish costs nothing and the person can
 * confirm at once. Keyed by the participant, never the address (CLAUDE §3.7). Fails open like
 * every limiter (ADR-016).
 */
@Injectable()
export class RoundSendLimit {
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) valkey: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  async take(participantId: string): Promise<{ allowed: boolean; retryAfter: number }> {
    const key = `rounds:${actorKey({ kind: 'participant', id: participantId }, this.env.ACTOR_HASH_SECRET)}`;
    const record = await this.limiter.increment(key, ROUND_SEND_INTERVAL_SECONDS * 1000, 1);
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }
}
