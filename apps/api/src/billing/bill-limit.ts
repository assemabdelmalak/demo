import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import {
  BILL_CHANGES_PER_MINUTE,
  BILL_READS_PER_MINUTE,
  BILL_REQUESTS_PER_MINUTE,
  DomainError,
} from '@radd/shared';

import { actorKey } from '../common/actor';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';

const WINDOW_MS = 60_000;

const LIMITS = {
  read: BILL_READS_PER_MINUTE,
  request: BILL_REQUESTS_PER_MINUTE,
  change: BILL_CHANGES_PER_MINUTE,
} as const;

/**
 * What one person may do with the bill in a minute (API §8, ADR-070): 30 reads, asking for it
 * twice, and 10 changes of the split or their note (the last two counted only when they would
 * change something). Keyed by the participant, never the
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
    kind: keyof typeof LIMITS,
    participantId: string,
  ): Promise<{ allowed: boolean; retryAfter: number }> {
    const actor = actorKey({ kind: 'participant', id: participantId }, this.env.ACTOR_HASH_SECRET);
    const record = await this.limiter.increment(`bill-${kind}:${actor}`, WINDOW_MS, LIMITS[kind]);
    return { allowed: !record.isBlocked, retryAfter: record.timeToBlockExpire };
  }

  /** Counts a change of the split or a note, or refuses it (`429` with Retry-After). */
  async takeChange(participantId: string): Promise<void> {
    const { allowed, retryAfter } = await this.take('change', participantId);
    if (!allowed) {
      throw new DomainError('RATE_LIMITED', {
        detail: 'Too many changes to the bill from this person',
        extensions: { retryAfter },
      });
    }
  }
}
