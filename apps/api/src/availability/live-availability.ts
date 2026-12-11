import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';
import { z } from 'zod';

import { currentTenantScope, type DbHandle, loadPublicAvailabilitySource } from '@radd/db';
import {
  availabilityCache,
  type AvailabilitySource,
  availabilitySourceSchema,
  menuAvailabilityChangedPayloads,
  type PublicAvailability,
  realtimeRooms,
  resolveAvailability,
} from '@radd/shared';

import { DB } from '../db/db.module';
import { OutboxService } from '../outbox/outbox.service';
import { VALKEY } from '../valkey/valkey.module';

const cachedCopySchema = z.object({
  generation: z.string(),
  source: availabilitySourceSchema,
});

export interface AvailabilityChange {
  itemIds: readonly string[];
  optionIds: readonly string[];
  /** The new state of every row named. */
  available: boolean;
}

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

/**
 * Live availability (P2-T09, ADR-042). Postgres stays the truth: the "86" switches are written
 * and audited by the menu services, which then call `changed` in the same transaction for the
 * `menu.availability_changed` event. Valkey only holds a rebuildable copy of what the public
 * route answers, stamped with a generation number. Every committed change (and every publish
 * or new exchange rate) bumps the generation after its commit, before the event goes out, so a
 * copy built from rows read before the change is never used again, and a diner who refetches on
 * the event reads the new state. If the bump itself fails (Valkey down), the copy expires within
 * 15 seconds; if Valkey cannot be read, the route reads Postgres.
 */
@Injectable()
export class LiveAvailability {
  private readonly logger = new Logger(LiveAvailability.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly outbox: OutboxService,
  ) {}

  private scope() {
    const scope = currentTenantScope();
    if (!scope) throw new Error('LiveAvailability needs the request transaction');
    return scope;
  }

  /**
   * Rows switched off or back on in the current transaction. Call it once per direction, with
   * only the rows that changed; nothing is sent for an empty change.
   */
  async changed(restaurantId: string, change: AvailabilityChange): Promise<void> {
    if (change.itemIds.length === 0 && change.optionIds.length === 0) return;
    const scope = this.scope();
    this.invalidateAfterCommit(restaurantId);
    for (const payload of menuAvailabilityChangedPayloads(change)) {
      await this.outbox.add(scope.tx, {
        type: 'menu.availability_changed',
        aggregate: { type: 'restaurant', id: restaurantId },
        rooms: [
          realtimeRooms.restaurantPublic(restaurantId),
          realtimeRooms.restaurantStaff(restaurantId),
        ],
        payload,
      });
    }
  }

  /**
   * Retires the cached copy once the current transaction commits: for a publish and a new rate,
   * which change what the route answers without an availability event. Register it before the
   * transaction's own events so a listener that refetches on them reads the new state.
   */
  invalidateAfterCommit(restaurantId: string): void {
    this.scope().afterCommit(() => this.bump(restaurantId));
  }

  private async bump(restaurantId: string): Promise<void> {
    try {
      await this.valkey
        .multi()
        .incr(availabilityCache.generationKey(restaurantId))
        .del(availabilityCache.copyKey(restaurantId))
        .exec();
    } catch (error) {
      this.logger.warn(
        { err: errorFields(error), restaurantId },
        'could not retire the cached availability; it expires within 15 s',
      );
    }
  }

  /**
   * What diners cannot order at `at`, or undefined when the restaurant is not live or has
   * nothing published. Schedules are evaluated on every read, never cached.
   */
  async read(restaurantId: string, at = new Date()): Promise<PublicAvailability | undefined> {
    const source = await this.source(restaurantId);
    return source ? resolveAvailability(source, at) : undefined;
  }

  private async source(restaurantId: string): Promise<AvailabilitySource | undefined> {
    const copyKey = availabilityCache.copyKey(restaurantId);
    let generation: string | undefined;
    try {
      const [copy, current] = await this.valkey.mget(
        copyKey,
        availabilityCache.generationKey(restaurantId),
      );
      generation = current ?? '0';
      if (copy) {
        const parsed = cachedCopySchema.safeParse(JSON.parse(copy));
        if (parsed.success && parsed.data.generation === generation) return parsed.data.source;
      }
    } catch (error) {
      generation = undefined;
      this.logger.warn(
        { err: errorFields(error), restaurantId },
        'could not read the cached availability; reading the database',
      );
    }

    // The generation was read before the rows, so a change committed after this read leaves the
    // copy with an older generation than the counter, and the copy is ignored.
    const source = await loadPublicAvailabilitySource(this.handle.db, restaurantId);
    if (source && generation !== undefined) {
      try {
        await this.valkey.set(
          copyKey,
          JSON.stringify({ generation, source }),
          'EX',
          availabilityCache.copyTtlSeconds,
        );
      } catch (error) {
        this.logger.warn(
          { err: errorFields(error), restaurantId },
          'could not cache the availability',
        );
      }
    }
    return source;
  }
}
