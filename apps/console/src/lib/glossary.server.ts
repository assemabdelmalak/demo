import { notFound, redirect } from 'next/navigation';

import { type Glossary } from '@radd/shared';

import { serverApiClient } from './api.server';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';

/** The restaurant's own words for translations (`GET /restaurants/{rid}/glossary`). */
export async function loadGlossary(rid: string): Promise<Glossary> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/glossary', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/glossary answered ${String(response.status)}`);
}
