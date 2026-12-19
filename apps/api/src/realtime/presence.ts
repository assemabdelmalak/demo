import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { PRESENCE_ONLINE_MS } from '@radd/shared';

import { VALKEY } from '../valkey/valkey.module';

/** How long a session's presence set outlives its last ping: longer than any meal. */
const PRESENCE_KEY_TTL_MS = 4 * 60 * 60 * 1000;

/** A phone that pings faster than this is not written again (the set changes nothing). */
export const PRESENCE_MIN_WRITE_GAP_MS = 10_000;

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

/**
 * Who is at the table right now (ADR-060, GROUP_ORDERING §9): a participant is online for 60 s after
 * their phone's last `presence.ping` (sent every 25 s, and once on connecting). Kept only in Valkey,
 * one sorted set per session (participant → time of the last ping), never in Postgres: it is a
 * hint for the table bar's avatars, and losing it loses nothing. Valkey errors are logged and
 * answer "nobody online".
 */
@Injectable()
export class SessionPresence {
  private readonly logger = new Logger(SessionPresence.name);

  constructor(@Inject(VALKEY) private readonly valkey: Redis) {}

  static key(sessionId: string): string {
    return `presence:session:${sessionId}`;
  }

  /** Records a ping; resolves even when Valkey refuses it. */
  async touch(sessionId: string, participantId: string, now = Date.now()): Promise<void> {
    const key = SessionPresence.key(sessionId);
    try {
      await this.valkey
        .multi()
        .zadd(key, now, participantId)
        .zremrangebyscore(key, '-inf', now - PRESENCE_ONLINE_MS)
        .pexpire(key, PRESENCE_KEY_TTL_MS)
        .exec();
    } catch (error) {
      this.logger.warn({ err: errorFields(error) }, 'could not record presence');
    }
  }

  /** The participants who pinged in the last 60 s; empty when Valkey cannot answer. */
  async online(sessionId: string, now = Date.now()): Promise<string[]> {
    try {
      return await this.valkey.zrangebyscore(
        SessionPresence.key(sessionId),
        now - PRESENCE_ONLINE_MS,
        '+inf',
      );
    } catch (error) {
      this.logger.warn({ err: errorFields(error) }, 'could not read presence');
      return [];
    }
  }
}
