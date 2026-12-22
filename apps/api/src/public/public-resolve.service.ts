import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';

import {
  type DbHandle,
  findPublicRestaurantIdBySlug,
  findPublicTable,
  loadPublicMenuPointer,
} from '@radd/db';
import {
  DomainError,
  type LocalizedText,
  type MenuPointer,
  menuCache,
  menuPointerSchema,
  openStatusAt,
  type PublicRestaurant,
  type PublicTable,
} from '@radd/shared';

import { DB } from '../db/db.module';
import { SessionsService } from '../sessions/sessions.service';
import { VALKEY } from '../valkey/valkey.module';

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

/** An area's name as diners see it: the languages that have text. */
function localizedView(value: LocalizedText | null): LocalizedText | null {
  if (!value) return null;
  const kept = Object.fromEntries(
    Object.entries(value).filter(([, text]) => typeof text === 'string' && text.trim() !== ''),
  ) as LocalizedText;
  return Object.keys(kept).length > 0 ? kept : null;
}

/**
 * The diner's first request (P3-T01.a, ADR-049): which restaurant, table and published version a
 * printed code or a menu link leads to. The version and the snapshot's public profile are kept in
 * Valkey for 15 s under `menuCache.pointerKey`, which every publish deletes after its commit
 * (ADR-041). Valkey is only a cache: when it cannot be read or written, the answer comes from
 * Postgres. The open status is worked out on every answer, never cached here.
 */
@Injectable()
export class PublicResolveService {
  private readonly logger = new Logger(PublicResolveService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly sessions: SessionsService,
  ) {}

  /** `GET /public/restaurants/{slug}`: `404 NOT_FOUND` unless the restaurant is live. */
  async restaurant(slug: string, at = new Date()): Promise<PublicRestaurant> {
    const restaurantId = await findPublicRestaurantIdBySlug(this.handle.db, slug);
    const pointer = restaurantId ? await this.pointer(restaurantId) : undefined;
    if (!pointer) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    return this.answer(pointer, at);
  }

  /**
   * `GET /public/tables/{qrToken}`: `404 TABLE_NOT_FOUND` for a code that leads nowhere (unknown,
   * malformed, regenerated, deleted), `410 TABLE_INACTIVE` for a table switched off, `404
   * NOT_FOUND` when its restaurant is not live. Adds how the table orders and who is sitting
   * there (colours and initials only).
   */
  async table(qrToken: string, at = new Date()): Promise<PublicTable> {
    const table = await findPublicTable(this.handle.db, qrToken);
    if (!table) throw new DomainError('TABLE_NOT_FOUND');
    if (table.state === 'inactive') throw new DomainError('TABLE_INACTIVE');
    const pointer = table.state === 'live' ? await this.pointer(table.restaurantId) : undefined;
    if (table.state !== 'live' || !pointer) {
      throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    }
    // Read on every request: who is at the table changes by the second (ADR-059).
    const live = await this.sessions.tableSummary(table.restaurantId, table.tableId);
    return {
      ...this.answer(pointer, at),
      table: { id: table.tableId, label: table.label, area: localizedView(table.areaName) },
      orderingMode: live.orderingMode,
      session: live.session,
    };
  }

  private answer(pointer: MenuPointer, at: Date): PublicRestaurant {
    return {
      restaurant: pointer.restaurant,
      menuVersion: pointer.version,
      openStatus: openStatusAt(pointer.openingHours, pointer.restaurant.timezone, at),
    };
  }

  /** The cached pointer, or Postgres's when there is none (and then it is cached for 15 s). */
  private async pointer(restaurantId: string): Promise<MenuPointer | undefined> {
    const key = menuCache.pointerKey(restaurantId);
    try {
      const cached = await this.valkey.get(key);
      if (cached) {
        const parsed = menuPointerSchema.safeParse(JSON.parse(cached));
        if (parsed.success) return parsed.data;
      }
    } catch (error) {
      this.logger.warn(
        { err: errorFields(error), restaurantId },
        'could not read the cached menu pointer; reading Postgres',
      );
    }
    const pointer = await loadPublicMenuPointer(this.handle.db, restaurantId);
    if (!pointer) return undefined;
    try {
      await this.valkey.set(key, JSON.stringify(pointer), 'EX', menuCache.pointerTtlSeconds);
    } catch (error) {
      this.logger.warn(
        { err: errorFields(error), restaurantId },
        'could not cache the menu pointer',
      );
    }
    return pointer;
  }
}
