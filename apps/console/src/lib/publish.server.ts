import { notFound, redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { signInHref } from './navigation';
import { type MenuDraftSummary } from './publish';
import { requestedPath } from './session.server';

/**
 * What publishing now would change (`GET /restaurants/{rid}/menu/draft`), for the publish bar's
 * first paint (P2-T08.b). The layout has already checked the restaurant, so a 404 here means it
 * went away meanwhile.
 */
export async function loadDraftSummary(rid: string): Promise<MenuDraftSummary> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/menu/draft', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/menu/draft answered ${String(response.status)}`);
}
