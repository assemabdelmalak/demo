import { notFound, redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { type CurrentImport } from './menu-import';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';

/** What the import page opens with (`GET /restaurants/{rid}/imports/current`). */
export async function loadCurrentImport(rid: string): Promise<CurrentImport> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/imports/current', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/imports/current answered ${String(response.status)}`);
}
