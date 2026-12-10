import { notFound, redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';
import { type DiningFloor } from './tables';

/**
 * The restaurant's areas and tables (`GET /restaurants/{rid}/tables`) for the tables page. The layout has
 * already checked the restaurant, so a 404 here means it went away meanwhile.
 */
export async function loadFloor(rid: string): Promise<DiningFloor> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/tables', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/tables answered ${String(response.status)}`);
}
