import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { ITEM_MUTATIONS_PER_MINUTE } from '@radd/shared';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

export const ITEM_WINDOW_MS = 60_000;

/**
 * Changes one person may make to their lines in a minute (API §8, ADR-062): 60 adds, edits,
 * removals and moves together. Keyed by the participant, never the address (CLAUDE §3.7). Fails
 * open like every limiter (ADR-016).
 */
@Injectable()
export class ItemMutationLimit {
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) valkey: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  async take(participantId: string): Promise<{ allowed: boolean; retryAfter: number }> {
    const key = `items:${actorKey({ kind: 'participant', id: participantId }, this.env.ACTOR_HASH_SECRET)}`;
    const record = await this.limiter.increment(key, ITEM_WINDOW_MS, ITEM_MUTATIONS_PER_MINUTE);
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }
}
