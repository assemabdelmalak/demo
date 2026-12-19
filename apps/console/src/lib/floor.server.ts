import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { type LiveFloor, pickRestaurant } from './floor';
import { LAST_RESTAURANT_COOKIE, signInHref } from './navigation';
import { loadRestaurants, type Restaurant } from './restaurant.server';
import { requestedPath } from './session.server';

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
