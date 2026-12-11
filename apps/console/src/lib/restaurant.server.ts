import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

import { type components } from '@radd/api-client';

import { serverApiClient } from './api.server';
import { isRestaurantId, LAST_RESTAURANT_COOKIE, restaurantHome, signInHref } from './navigation';
import { type RestaurantDetail } from './restaurant-settings';
import { requestedPath } from './session.server';

export type Restaurant = components['schemas']['RestaurantDto'];

/** More than any plan allows an organisation; the list is one page (API §1 cursor pagination). */
const LIST_LIMIT = 100;

async function signedOut(): Promise<never> {
  redirect(signInHref(await requestedPath()));
}

/**
 * The active organisation's restaurants, once per request (the layout, the switcher and the root
 * share it). A failure other than signed out throws, so the error page says the API could not be
 * reached instead of pretending there is no restaurant.
 */
export const loadRestaurants = cache(async (): Promise<Restaurant[]> => {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants', { params: { query: { limit: LIST_LIMIT } } });
  if (data) return data.items;
  if (response.status === 401) return signedOut();
  throw new Error(`GET /v1/restaurants answered ${String(response.status)}`);
});

/**
 * The restaurant named in `/r/{rid}/…`, as the API shows it to the visitor (ADR-036). A malformed
 * ID, a restaurant that does not exist and one of another organisation all look the same: the
 * console's 404 page, as the API answers 404 for all three.
 */
export const requireRestaurant = cache(async (rid: string): Promise<RestaurantDetail> => {
  if (!isRestaurantId(rid)) notFound();
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) return signedOut();
  throw new Error(`GET /v1/restaurants/{rid} answered ${String(response.status)}`);
});

/**
 * Where an owner or manager lands: the restaurant they used last (the cookie proxy.ts keeps), if
 * the API still lists it for them, else the first one, else "Create your restaurant".
 */
export async function ownerHome(): Promise<string> {
  const lastUsed = (await cookies()).get(LAST_RESTAURANT_COOKIE)?.value ?? null;
  return restaurantHome(await loadRestaurants(), lastUsed);
}
