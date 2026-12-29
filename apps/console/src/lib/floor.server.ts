import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { type LiveFloor, pickRestaurant } from './floor';
import { type KitchenBoard } from './kitchen';
import { LAST_RESTAURANT_COOKIE, signInHref } from './navigation';
import { loadRestaurants, type Restaurant } from './restaurant.server';
import { requestedPath } from './session.server';
import { type TableDetail } from './table-detail';

/**
 * The restaurant the floor shows (P4-T09.a): `?r=` when it names one of the organisation's, else
 * the one used last in the console, else the first. Null when the organisation has none yet.
 */
export async function floorRestaurant(
  asked: string | undefined,
): Promise<{ restaurant: Restaurant; restaurants: Restaurant[] } | null> {
  const restaurants = await loadRestaurants();
  const lastUsed = (await cookies()).get(LAST_RESTAURANT_COOKIE)?.value ?? null;
  const id = pickRestaurant(restaurants, asked, lastUsed);
  const restaurant = restaurants.find((candidate) => candidate.id === id);
  return restaurant ? { restaurant, restaurants } : null;
}

/** `GET /v1/restaurants/{rid}/live` for the floor's first paint; the screen reads it again live. */
export async function loadLiveFloor(rid: string): Promise<LiveFloor> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/live', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/live answered ${String(response.status)}`);
}

/**
 * `GET /v1/restaurants/{rid}/sessions/{sid}` for a table detail's first paint (P4-T09.b); a
 * session of another restaurant, or none, is the page's 404.
 */
export async function loadTableDetail(rid: string, sid: string): Promise<TableDetail> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/sessions/{sid}', { params: { path: { rid, sid } } });
  if (data) return data;
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  if (response.status === 404 || response.status === 400) notFound();
  throw new Error(`GET /v1/restaurants/{rid}/sessions/{sid} answered ${String(response.status)}`);
}

/** `GET /v1/restaurants/{rid}/kitchen` for the kitchen display's first paint (P4-T10). */
export async function loadKitchenBoard(rid: string): Promise<KitchenBoard> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/kitchen', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/kitchen answered ${String(response.status)}`);
}

/**
 * The clock a page's timers start from (`useNow` in `lib/use-now.ts`). A server component renders
 * once for each visit, so reading the time there is safe; the browser gets this same value.
 */
export const renderClock = (): number => Date.now();
