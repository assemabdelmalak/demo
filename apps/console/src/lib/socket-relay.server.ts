import { loadEnv } from '@radd/config/env';

import { readCapped, relayRequestHeaders, relayResponseHeaders } from './device-relay.server';

/**
 * The console's own address for a shared tablet's live connection (P4-T03.a, ADR-060). A tablet's
 * PIN session counts only with its device cookie (ADR-026), which lives on the console's host, so
 * the tablet cannot open `/staff` on the API's address directly. It connects here instead, and
 * this route passes Socket.IO's long-polling requests to the API with the same short header list
 * as the device relay (`relayRequestHeaders`: the browser's `Origin`, the API's cookies, the
 * request ID).
 *
 * Polling only: a route handler cannot take over the connection for a WebSocket, so the console's
 * client asks for `transports: ['polling']` and `addTrailingSlash: false` here. Signed-in
 * browsers with no PIN session keep connecting to the API's address directly, with WebSockets.
 */

/** Engine.IO's request bodies are a few packets; the API itself caps messages at 16 KB. */
export const SOCKET_RELAY_BODY_LIMIT_BYTES = 16 * 1024;

/** The only query parameters Engine.IO sends on a polling request. */
const QUERY_KEYS = ['EIO', 'transport', 'sid', 't'] as const;

/** Engine.IO's session IDs and cache-busters: short, URL-safe tokens. */
const TOKEN = /^[\w-]{1,64}$/;

function problem(status: number, code: string, title: string): Response {
  return Response.json(
    { type: 'about:blank', title, status, code },
    {
      status,
      headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
    },
  );
}

/**
 * The API path and query for a polling request, or null when it is anything else: protocol 4,
 * `transport=polling`, and only Engine.IO's own parameters, each a short token.
 */
export function socketRelayPath(search: URLSearchParams): string | null {
  for (const name of search.keys()) {
    if (!(QUERY_KEYS as readonly string[]).includes(name)) return null;
  }
  if (search.get('EIO') !== '4' || search.get('transport') !== 'polling') return null;
  const query = new URLSearchParams({ EIO: '4', transport: 'polling' });
  for (const name of ['sid', 't'] as const) {
    const values = search.getAll(name);
    if (values.length > 1) return null;
    const [value] = values;
    if (value === undefined) continue;
    if (!TOKEN.test(value)) return null;
    query.set(name, value);
  }
  return `/socket.io/?${query.toString()}`;
}

/** Passes one polling request to the API and its answer back. */
export async function relaySocketCall(
  request: Request,
  fetchApi: typeof fetch = fetch,
): Promise<Response> {
  const path = socketRelayPath(new URL(request.url).searchParams);
  if (!path) return problem(400, 'POLLING_ONLY', 'Only long-polling is relayed here');

  let body: ArrayBuffer | undefined;
  if (request.method === 'POST') {
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (declared > SOCKET_RELAY_BODY_LIMIT_BYTES) {
      return problem(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
    }
    const read = await readCapped(request, SOCKET_RELAY_BODY_LIMIT_BYTES);
    if (!read) return problem(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
    body = read;
  }

  const env = loadEnv('console');
  let answer: Response;
  try {
    answer = await fetchApi(new URL(path, env.API_PUBLIC_URL), {
      method: request.method,
      headers: relayRequestHeaders(request.headers, env.CLIENT_IP_HEADER),
      ...(body && body.byteLength > 0 ? { body } : {}),
      redirect: 'manual',
      cache: 'no-store',
      // A poll is held open for up to 25 s; a tablet that goes away ends it here too.
      signal: request.signal,
    });
  } catch {
    return problem(502, 'API_UNREACHABLE', 'The API could not be reached');
  }
  return new Response(await answer.arrayBuffer(), {
    status: answer.status,
    headers: relayResponseHeaders(answer.headers),
  });
}
