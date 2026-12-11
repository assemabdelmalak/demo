import { headers } from 'next/headers';

import { type ApiClient, createApiClient } from '@radd/api-client';
import { loadEnv } from '@radd/config/env';
import { REQUEST_ID_HEADER } from '@radd/shared';

/**
 * Better Auth's cookies, in every environment's spelling: `radd.…` in production, `radd-staging.…`
 * and `radd-local.…` elsewhere (ADR-023), with the `__Secure-` prefix on HTTPS. The console's own
 * cookies (`radd_console_theme`, `NEXT_LOCALE`) do not match and stay out of API requests.
 */
const AUTH_COOKIE = /^(?:__Secure-|__Host-)?radd(?:-[a-z0-9]+)?\./;

/**
 * A shared tablet's device cookie, which lives on the console's host since P2-T11.c (ADR-026):
 * `__Host-radd_device` over HTTPS, `radd_device` over plain HTTP. The API accepts a PIN session
 * only together with it, so the console's server passes it on when it renders the tablet's pages.
 */
const DEVICE_COOKIE = /^(?:__Host-)?radd_device$/;

/**
 * The incoming `Cookie` header reduced to the cookies the API reads (the session cookies and the
 * tablet's device cookie), or null when none is left.
 */
export function authCookieHeader(cookie: string | null): string | null {
  if (!cookie) return null;
  const kept = cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const eq = part.indexOf('=');
      const name = part.slice(0, eq);
      return eq > 0 && (AUTH_COOKIE.test(name) || DEVICE_COOKIE.test(name));
    });
  return kept.length > 0 ? kept.join('; ') : null;
}

/**
 * Whether the visitor carries a Better Auth session cookie at all. Without one the API can only
 * answer 401, so the console does not ask it: anonymous page renders would otherwise all be
 * counted against the console's own address by the API's rate limit (security review of Phase 2).
 */
export function hasSessionCookie(cookie: string | null): boolean {
  return (authCookieHeader(cookie) ?? '').split('; ').some((part) => {
    const name = part.slice(0, part.indexOf('='));
    return AUTH_COOKIE.test(name) && name.endsWith('.session_token');
  });
}

/**
 * API client for server components and route handlers. It forwards the request ID set by
 * proxy.ts, so the API logs this call under the same ID as the page request (P0-T09), and the
 * visitor's session cookie (with a shared tablet's device cookie), so the API answers as them.
 * Nothing else from the page request is passed on.
 *
 * Node's `fetch` sends no `Origin`, and the API refuses a cookie-carrying write without one
 * (ADR-045), so every request names the console's own origin, as the browser would.
 */
export async function serverApiClient(): Promise<ApiClient> {
  const incoming = await headers();
  const env = loadEnv('console');
  const requestId = incoming.get(REQUEST_ID_HEADER);
  const cookie = authCookieHeader(incoming.get('cookie'));
  const forwarded: Record<string, string> = { origin: new URL(env.CONSOLE_PUBLIC_URL).origin };
  if (requestId) forwarded[REQUEST_ID_HEADER] = requestId;
  if (cookie) forwarded.cookie = cookie;
  return createApiClient({ baseUrl: env.API_PUBLIC_URL, headers: forwarded });
}
