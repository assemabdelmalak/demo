import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { BILL_READS_PER_MINUTE, BILL_REQUESTS_PER_MINUTE } from '@radd/shared';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

const WINDOW_MS = 60_000;

/**
 * What one person may do with the bill in a minute (API §8, ADR-070): 30 reads, and asking for it
 * twice (counted only when the table's status would change). Keyed by the participant, never the
 * address (CLAUDE §3.7). Fails open like every limiter (ADR-016).
 */
@Injectable()
export class BillLimit {
  private readonly limiter: SlidingWindowThrottlerStorage;

  constructor(
    @Inject(VALKEY) valkey: Redis,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.limiter = new SlidingWindowThrottlerStorage(valkey, 'rl:');
  }

  async take(
    kind: 'read' | 'request',
    participantId: string,
  ): Promise<{ allowed: boolean; retryAfter: number }> {
    const actor = actorKey({ kind: 'participant', id: participantId }, this.env.ACTOR_HASH_SECRET);
    const limit = kind === 'read' ? BILL_READS_PER_MINUTE : BILL_REQUESTS_PER_MINUTE;
    const record = await this.limiter.increment(`bill-${kind}:${actor}`, WINDOW_MS, limit);
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }
}
