import { type NextRequest, NextResponse } from 'next/server';

import { normalizeRequestId, REQUEST_ID_HEADER } from '@radd/shared';

import { LAST_RESTAURANT_COOKIE, restaurantIdFromPath } from './lib/navigation';
import { PATH_HEADER } from './lib/request-path';

/** About six months: long enough to survive holidays, short enough not to linger. */
const LAST_RESTAURANT_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

/** Next.js marks the requests its router sends ahead of a click; they are not visits. */
function isPrefetch(request: NextRequest): boolean {
  return (
    request.headers.has('next-router-prefetch') ||
    request.headers.has('next-router-segment-prefetch')
  );
}

/**
 * Remembers the restaurant of an owner-shell page (ADR-036) so `/` can reopen it. Only a
 * well-formed ID is stored, and the root page uses it only if the API lists that restaurant for
 * the visitor, so the cookie can never grant or reveal anything.
 */
function rememberRestaurant(request: NextRequest, response: NextResponse): void {
  if (isPrefetch(request)) return;
  const restaurantId = restaurantIdFromPath(request.nextUrl.pathname);
  if (!restaurantId || request.cookies.get(LAST_RESTAURANT_COOKIE)?.value === restaurantId) return;
  response.cookies.set(LAST_RESTAURANT_COOKIE, restaurantId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
    maxAge: LAST_RESTAURANT_MAX_AGE_SECONDS,
  });
}

/**
 * Gives every request an ID (P0-T09): kept when the caller sent a valid one, otherwise minted.
 * Server code reads it from the request headers and forwards it to the API (lib/api.server.ts),
 * and the response carries it so a user-reported problem can be traced through every log.
 *
 * It also passes the requested path and query to server components, which Next.js does not give
 * layouts, so a signed-out visitor can be sent to sign-in and back to the same page. The value
 * is always overwritten here, never taken from the client. And it remembers the restaurant last
 * opened (`rememberRestaurant`).
 */
export function proxy(request: NextRequest): NextResponse {
  const requestId = normalizeRequestId(request.headers.get(REQUEST_ID_HEADER));
  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  headers.set(PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(REQUEST_ID_HEADER, requestId);
  rememberRestaurant(request, response);
  return response;
}

export const config = {
  // Build assets and images need no ID.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
