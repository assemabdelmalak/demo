import { cache } from 'react';

import { type MenuPreview, menuPreviewSchema } from '@radd/shared';

import { publicMenuApiClient, serverApiClient } from '@/lib/api.server';
import {
  loadLiveAvailability,
  loadSnapshot,
  resolveRestaurant,
  resolveTable,
} from '@/lib/menu-loader';
import { isPreviewToken } from '@/lib/preview';

/**
 * The menu reads of one page request, each made once however many times the page and its
 * metadata ask (React `cache` lasts one request only; what Next keeps across requests is decided
 * in `menu-loader.ts`).
 */
export const getTable = cache(async (qrToken: string) =>
  resolveTable(await serverApiClient(), qrToken),
);

export const getRestaurant = cache(async (slug: string) =>
  resolveRestaurant(await serverApiClient(), slug),
);

export const getSnapshot = cache((restaurantId: string, version: number) =>
  loadSnapshot(publicMenuApiClient(), restaurantId, version),
);

/** The live availability answer: the rate, sold-out dishes and closed categories (ADR-050). */
export const getAvailability = cache(async (restaurantId: string) =>
  loadLiveAvailability(await serverApiClient(), restaurantId),
);

/**
 * The owner's preview, or null when the link has ended, was cancelled or was never one. A draft
 * kept for an hour, read fresh on every visit and never cached (ADR-041).
 */
export const getPreview = cache(async (token: string): Promise<MenuPreview | null> => {
  if (!isPreviewToken(token)) return null;
  const api = await serverApiClient();
  const { data, response } = await api.GET('/v1/public/menu-previews/{token}', {
    params: { path: { token } },
    cache: 'no-store',
  });
  if (response.status === 404 || response.status === 400) return null;
  if (!data) throw new Error(`The menu preview could not be read (${String(response.status)})`);
  return menuPreviewSchema.parse(data);
});

/** The menu changed twice while loading; the error page asks the diner to try again. */
export class MenuRetryError extends Error {
  constructor() {
    super('The menu was replaced twice while loading');
    this.name = 'MenuRetryError';
  }
}
