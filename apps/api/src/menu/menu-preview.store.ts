import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { type MenuPreview, menuPreviewSchema, type MenuSnapshotContent } from '@radd/shared';

import { VALKEY } from '../valkey/valkey.module';

/** How long a preview link works (ADR-041). */
export const MENU_PREVIEW_TTL_SECONDS = 60 * 60;

const key = (token: string) => `menu-preview:${token}`;

/**
 * Draft snapshots kept for an hour under a random token, so the diner's preview page can show
 * the draft without the public route ever reading tenant tables (ADR-041). The token is the only
 * credential: 32 random bytes, never logged (the path is masked, ADR-019).
 */
@Injectable()
export class MenuPreviewStore {
  constructor(@Inject(VALKEY) private readonly valkey: Redis) {}

  async create(
    snapshot: MenuSnapshotContent,
    now = new Date(),
  ): Promise<{ token: string; expiresAt: string }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + MENU_PREVIEW_TTL_SECONDS * 1000).toISOString();
    const preview: MenuPreview = { expiresAt, snapshot };
    await this.valkey.set(key(token), JSON.stringify(preview), 'EX', MENU_PREVIEW_TTL_SECONDS);
    return { token, expiresAt };
  }

  /** The preview, or undefined once it has expired (or never existed). */
  async read(token: string): Promise<MenuPreview | undefined> {
    const stored = await this.valkey.get(key(token));
    if (stored === null) return undefined;
    const parsed = menuPreviewSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : undefined;
  }
}
