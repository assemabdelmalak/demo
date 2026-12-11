import { notFound, redirect } from 'next/navigation';

import { type AllergenMatrix } from './allergens';
import { serverApiClient } from './api.server';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';

/**
 * Every dish of the restaurant with its 14 allergens (`GET /restaurants/{rid}/allergens/matrix`),
 * unfiltered: the page filters what it shows, and the counts cover every dish. The layout has
 * already checked the restaurant, so a 404 here means it went away meanwhile.
 */
export async function loadAllergenMatrix(rid: string): Promise<AllergenMatrix> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/allergens/matrix', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/allergens/matrix answered ${String(response.status)}`);
}
