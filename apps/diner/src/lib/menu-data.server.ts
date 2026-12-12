import { cache } from 'react';

import { publicMenuApiClient, serverApiClient } from '@/lib/api.server';
import { loadLiveRate, loadSnapshot, resolveRestaurant, resolveTable } from '@/lib/menu-loader';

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

export const getLiveRate = cache(async (restaurantId: string) =>
  loadLiveRate(await serverApiClient(), restaurantId),
);

/** The menu changed twice while loading; the error page asks the diner to try again. */
export class MenuRetryError extends Error {
  constructor() {
    super('The menu was replaced twice while loading');
    this.name = 'MenuRetryError';
  }
}
