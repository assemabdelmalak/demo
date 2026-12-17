import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import {
  type MenuPreview,
  type MenuPreviewCreated,
  menuPreviewLinkSchema,
  menuPreviewSchema,
  menuPreviewTokenSchema,
  type MenuSnapshotContent,
} from '@radd/shared';

import { VALKEY } from '../valkey/valkey.module';

/** How long a preview link works (ADR-041). */
export const MENU_PREVIEW_TTL_SECONDS = 60 * 60;

/** The draft a link shows, read by the public route. */
const tokenKey = (token: string) => `menu-preview:${token}`;
/** The restaurant's open links, so any of them can be cancelled (the owner's decision). */
const indexKey = (restaurantId: string) => `menu-previews:${restaurantId}`;

/** A new link's credential: 32 random bytes, base64url. */
export function newPreviewToken(): string {
  return randomBytes(32).toString('base64url');
}

const storedLinkSchema = menuPreviewLinkSchema.extend({ token: menuPreviewTokenSchema });
type StoredLink = MenuPreviewCreated;

export interface NewPreview {
  restaurantId: string;
  id: string;
  token: string;
  snapshot: MenuSnapshotContent;
  /** The restaurant's rate now, shown with the draft's prices (ADR-051). */
  lbpRate: number;
  createdByUserId: string;
  now?: Date;
}

/**
 * Draft snapshots kept for an hour under a random token, so the diner's preview page can show
 * the draft without the public route ever reading tenant tables (ADR-041). The token is the
 * link's only credential, never logged (the path is masked, ADR-019).
 *
 * Each restaurant also keeps a hash of its open links (ID → token, creator, times), so an owner
 * can list them and cancel any one, which deletes the draft behind its token at once. The hash
 * expires with its newest link; entries past their hour are pruned when read. The callers check
 * the restaurant under its tenant first: these keys carry no tenant of their own.
 */
@Injectable()
export class MenuPreviewStore {
  constructor(@Inject(VALKEY) private readonly valkey: Redis) {}

  /** Stores the draft behind its token and lists the link with the restaurant's others. */
  async create(preview: NewPreview): Promise<MenuPreviewCreated> {
    const now = preview.now ?? new Date();
    const expiresAt = new Date(now.getTime() + MENU_PREVIEW_TTL_SECONDS * 1000).toISOString();
    const link: StoredLink = {
      id: preview.id,
      token: preview.token,
      createdAt: now.toISOString(),
      expiresAt,
      createdByUserId: preview.createdByUserId,
    };
    const shown: MenuPreview = { expiresAt, snapshot: preview.snapshot, lbpRate: preview.lbpRate };
    await this.valkey
      .multi()
      .set(tokenKey(link.token), JSON.stringify(shown), 'EX', MENU_PREVIEW_TTL_SECONDS)
      .hset(indexKey(preview.restaurantId), link.id, JSON.stringify(link))
      .expire(indexKey(preview.restaurantId), MENU_PREVIEW_TTL_SECONDS)
      .exec();
    return link;
  }

  /** The restaurant's links still open, newest first; expired entries are pruned. */
  async open(restaurantId: string, now = new Date()): Promise<StoredLink[]> {
    const entries = await this.valkey.hgetall(indexKey(restaurantId));
    const open: StoredLink[] = [];
    const stale: string[] = [];
    for (const [id, value] of Object.entries(entries)) {
      const link = parseLink(value);
      if (link && Date.parse(link.expiresAt) > now.getTime()) open.push(link);
      else stale.push(id);
    }
    if (stale.length > 0) await this.valkey.hdel(indexKey(restaurantId), ...stale);
    return open.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  /** One open link of the restaurant, or undefined once it has expired or been cancelled. */
  async find(restaurantId: string, id: string, now = new Date()): Promise<StoredLink | undefined> {
    const value = await this.valkey.hget(indexKey(restaurantId), id);
    const link = value === null ? undefined : parseLink(value);
    return link && Date.parse(link.expiresAt) > now.getTime() ? link : undefined;
  }

  /** Ends a link at once: its draft is deleted, so the next read answers `PREVIEW_EXPIRED`. */
  async cancel(restaurantId: string, link: StoredLink): Promise<void> {
    await this.valkey
      .multi()
      .del(tokenKey(link.token))
      .hdel(indexKey(restaurantId), link.id)
      .exec();
  }

  /** The preview, or undefined once it has expired, been cancelled, or never existed. */
  async read(token: string): Promise<MenuPreview | undefined> {
    const stored = await this.valkey.get(tokenKey(token));
    if (stored === null) return undefined;
    const parsed = menuPreviewSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : undefined;
  }
}

function parseLink(value: string): StoredLink | undefined {
  try {
    const parsed = storedLinkSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
