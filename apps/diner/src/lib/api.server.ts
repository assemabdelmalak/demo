import { headers } from 'next/headers';

import { type ApiClient, createApiClient } from '@radd/api-client';
import { loadEnv } from '@radd/config/env';
import { REQUEST_ID_HEADER } from '@radd/shared';

/**
 * API client for server components and route handlers.
 *
 * - The request ID set by proxy.ts, so the API logs this call under the same ID as the page
 *   request (P0-T09).
 * - The diner's own `Origin`, which the API asks of every write that carries cookies (ADR-045).
 * - The diner's address in `CLIENT_IP_HEADER`, as the edge set it, so the API counts its public
 *   limits per diner rather than per diner server (ADR-049, like the console's relay). Without
 *   the setting nothing is forwarded and the API uses the connection's address.
 */
export async function serverApiClient(): Promise<ApiClient> {
  const incoming = await headers();
  const env = loadEnv('diner');
  const sent: Record<string, string> = { origin: new URL(env.DINER_PUBLIC_URL).origin };
  const requestId = incoming.get(REQUEST_ID_HEADER);
  if (requestId) sent[REQUEST_ID_HEADER] = requestId;
  if (env.CLIENT_IP_HEADER) {
    const clientIp = incoming.get(env.CLIENT_IP_HEADER);
    if (clientIp) sent[env.CLIENT_IP_HEADER] = clientIp;
  }
  return createApiClient({ baseUrl: env.API_PUBLIC_URL, headers: sent });
}

/**
 * API client for the published menu itself, which Next keeps by version (`loadSnapshot`). It
 * sends no per-request header, because Next keys what it keeps by the request's headers too: a
 * request ID would make every visit miss. The menu is public and the same for everyone.
 */
export function publicMenuApiClient(): ApiClient {
  return createApiClient({ baseUrl: loadEnv('diner').API_PUBLIC_URL });
}
