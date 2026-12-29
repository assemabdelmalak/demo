import { notFound, redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { type MenuDraft } from './menu-categories';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';

/**
 * The restaurant's draft menu (`GET /restaurants/{rid}/menu`) for the menu editor. The layout has
 * already checked the restaurant, so a 404 here means it went away meanwhile.
 */
export async function loadMenuDraft(rid: string): Promise<MenuDraft> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/menu', { params: { path: { rid } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/menu answered ${String(response.status)}`);
}

/** Whether the menu has no category yet. A page that only offers help goes on without an answer. */
export async function menuIsEmpty(rid: string): Promise<boolean> {
  const { data } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/menu', { params: { path: { rid } } });
  return data?.categories.length === 0;
}
