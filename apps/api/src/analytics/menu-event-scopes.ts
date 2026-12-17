import { Inject, Injectable } from '@nestjs/common';

import { type DbHandle, loadPublicMenuEventScope } from '@radd/db';
import { type MenuEventScope } from '@radd/shared';

import { DB } from '../db/db.module';

/** As long as the menu pointer cache (ADR-049): a publish reaches the check within 15 s. */
export const SCOPE_TTL_MS = 15_000;
/** Restaurants kept in memory at once; the oldest is forgotten first. */
const MAX_SCOPES = 1_000;

interface CachedScope {
  scope: MenuEventScope | undefined;
  expiresAt: number;
}

/**
 * What analytics events may name, per restaurant (ADR-056): the dishes and categories of its
 * current published menu, kept in this process for 15 s so a busy dining room costs one small
 * read per restaurant every 15 s. A restaurant that is not live is remembered too, as "none".
 * During the 15 s after a publish, an event naming a dish the new version removed can still be
 * kept, and one naming a dish it added dropped; both only touch analytics.
 */
@Injectable()
export class MenuEventScopes {
  private readonly scopes = new Map<string, CachedScope>();

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async get(restaurantId: string, now = Date.now()): Promise<MenuEventScope | undefined> {
    const key = restaurantId.toLowerCase();
    const cached = this.scopes.get(key);
    if (cached && cached.expiresAt > now) return cached.scope;
    const scope = await loadPublicMenuEventScope(this.handle.db, key);
    this.scopes.delete(key);
    if (this.scopes.size >= MAX_SCOPES) {
      const oldest = this.scopes.keys().next().value;
      if (oldest !== undefined) this.scopes.delete(oldest);
    }
    this.scopes.set(key, { scope, expiresAt: now + SCOPE_TTL_MS });
    return scope;
  }
}
