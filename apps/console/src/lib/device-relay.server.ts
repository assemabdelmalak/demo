import { loadEnv } from '@radd/config/env';
import { REQUEST_ID_HEADER } from '@radd/shared';

import { authCookieHeader } from './api.server';

/**
 * The console's own address for a shared tablet's three device calls (P2-T11.c, ADR-026): register
 * the tablet, list who may switch onto it, and switch. Their answers set the device cookie (and,
 * for the switch, the PIN session), so the browser keeps the device cookie on the console's host,
 * where every page request carries it and the console's server can pass it on to the API. The API
 * still refuses a PIN session without that cookie.
 *
 * The relay is deliberately narrow: a fixed API path built from a checked ID, a short list of
 * request headers (the browser's own `Origin`, so the API's Origin rule of ADR-045 judges the real
 * caller), the API's cookies only, and a short list of response headers back.
 */

/** UUIDs only: an ID is put into the API path, so nothing else may reach it. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The bodies are a name or a member ID and a PIN; anything larger is not ours. */
export const RELAY_BODY_LIMIT_BYTES = 4 * 1024;

/** Request headers passed on as sent. `origin` above all: the API checks it, never the relay. */
const REQUEST_HEADERS = ['origin', 'content-type', 'idempotency-key', 'accept-language'] as const;

/** Response headers handed back. `set-cookie` is handled on its own (it may repeat). */
const RESPONSE_HEADERS = [
  'content-type',
  // A bill's PDF: shown in the browser, and the name it is saved under.
  'content-disposition',
  'retry-after',
  'idempotent-replayed',
  REQUEST_ID_HEADER,
] as const;

/**
 * A staff decision names every line of a round, each refused one with a reason of up to 140
 * characters: well under this, and still small.
 */
export const FLOOR_RELAY_BODY_LIMIT_BYTES = 64 * 1024;

export type DeviceRoute =
  | { kind: 'register'; restaurantId: string }
  | { kind: 'members'; deviceId: string }
  | { kind: 'switch'; deviceId: string }
  // The live floor of a tablet's PIN session (P4-T09.a, ADR-064): the read and the decisions.
  | { kind: 'live'; restaurantId: string }
  | { kind: 'decide'; restaurantId: string; roundId: string }
  | { kind: 'line'; restaurantId: string; itemId: string }
  | { kind: 'remove-line'; restaurantId: string; itemId: string }
  // A table's detail (P4-T09.b, ADR-064): its read, the menu to add from, and staff's changes.
  | { kind: 'staff-menu'; restaurantId: string }
  | {
      kind: 'session';
      restaurantId: string;
      sessionId: string;
      // `close` is the session's life (P4-T12). The rest are the bill's (P5-T03.b): its read,
      // asking for it, opening the table again, how it is split, and recording a payment.
      action?:
        | 'guests'
        | 'items'
        | 'transfer'
        | 'close'
        | 'bill'
        | 'bill-request'
        | 'reopen'
        | 'split-mode'
        | 'payments'
        // The whole bill as a PDF (P5-T04.b, ADR-073), which the tablet opens in a tab of its own.
        | 'receipt.pdf';
    }
  // Staff remove a person from a table's detail (P4-T12), let someone waiting in (ADR-059), or let
  // one person who asked for their own bill order again (ADR-070).
  | {
      kind: 'person';
      restaurantId: string;
      sessionId: string;
      participantId: string;
      action: 'remove' | 'approve' | 'reopen';
    }
  | {
      kind: 'line-action';
      restaurantId: string;
      itemId: string;
      // `kitchen-status` and `served` are the kitchen display's and the floor's (P4-T10).
      action: 'move' | 'shares' | 'void' | 'kitchen-status' | 'served';
    }
  // The kitchen display (P4-T10, ADR-064): its read and "Bump order".
  | { kind: 'kitchen'; restaurantId: string }
  | { kind: 'bump'; restaurantId: string; roundId: string }
  // Waiter calls on the floor (P4-T11, ADR-065): "On my way" and "Done".
  | { kind: 'call'; restaurantId: string; callId: string; action: 'ack' | 'resolve' };

const restaurantPath = (restaurantId: string) => `/v1/restaurants/${restaurantId.toLowerCase()}`;

/** The API path for a device route, or null when an ID is not a UUID. */
export function deviceRoutePath(route: DeviceRoute): string | null {
  switch (route.kind) {
    case 'register':
      return ID.test(route.restaurantId)
        ? `${restaurantPath(route.restaurantId)}/staff-devices`
        : null;
    case 'members':
    case 'switch':
      return ID.test(route.deviceId)
        ? `/v1/staff-devices/${route.deviceId.toLowerCase()}/${route.kind}`
        : null;
    case 'live':
      return ID.test(route.restaurantId) ? `${restaurantPath(route.restaurantId)}/live` : null;
    case 'decide':
      return ID.test(route.restaurantId) && ID.test(route.roundId)
        ? `${restaurantPath(route.restaurantId)}/rounds/${route.roundId.toLowerCase()}/decide`
        : null;
    case 'line':
    case 'remove-line': {
      if (!ID.test(route.restaurantId) || !ID.test(route.itemId)) return null;
      const line = `${restaurantPath(route.restaurantId)}/session-items/${route.itemId.toLowerCase()}`;
      return route.kind === 'line' ? line : `${line}/remove`;
    }
    case 'staff-menu':
      return ID.test(route.restaurantId) ? `${restaurantPath(route.restaurantId)}/live/menu` : null;
    case 'session': {
      if (!ID.test(route.restaurantId) || !ID.test(route.sessionId)) return null;
      const session = `${restaurantPath(route.restaurantId)}/sessions/${route.sessionId.toLowerCase()}`;
      return route.action ? `${session}/${route.action}` : session;
    }
    case 'person':
      return ID.test(route.restaurantId) && ID.test(route.sessionId) && ID.test(route.participantId)
        ? `${restaurantPath(route.restaurantId)}/sessions/${route.sessionId.toLowerCase()}/participants/${route.participantId.toLowerCase()}/${route.action}`
        : null;
    case 'kitchen':
      return ID.test(route.restaurantId) ? `${restaurantPath(route.restaurantId)}/kitchen` : null;
    case 'bump':
      return ID.test(route.restaurantId) && ID.test(route.roundId)
        ? `${restaurantPath(route.restaurantId)}/rounds/${route.roundId.toLowerCase()}/bump`
        : null;
    case 'call':
      return ID.test(route.restaurantId) && ID.test(route.callId)
        ? `${restaurantPath(route.restaurantId)}/waiter-calls/${route.callId.toLowerCase()}/${route.action}`
        : null;
    case 'line-action':
      return ID.test(route.restaurantId) && ID.test(route.itemId)
        ? `${restaurantPath(route.restaurantId)}/session-items/${route.itemId.toLowerCase()}/${route.action}`
        : null;
  }
}

/** The largest body a route takes: the device calls' are tiny, the floor's a little larger. */
export function relayBodyLimit(route: DeviceRoute): number {
  return route.kind === 'register' || route.kind === 'members' || route.kind === 'switch'
    ? RELAY_BODY_LIMIT_BYTES
    : FLOOR_RELAY_BODY_LIMIT_BYTES;
}

/**
 * The headers sent to the API: the listed ones, the API's cookies, the request ID set by proxy.ts
 * and, when the console sits behind an edge that names the client's address, that one header
 * (ADR-016). Without it the API counts the tablet's calls against the console's own address.
 */
export function relayRequestHeaders(incoming: Headers, clientIpHeader?: string): Headers {
  const sent = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) sent.set(name, value);
  }
  const cookie = authCookieHeader(incoming.get('cookie'));
  if (cookie) sent.set('cookie', cookie);
  const requestId = incoming.get(REQUEST_ID_HEADER);
  if (requestId) sent.set(REQUEST_ID_HEADER, requestId);
  if (clientIpHeader) {
    const clientIp = incoming.get(clientIpHeader);
    if (clientIp) sent.set(clientIpHeader, clientIp);
  }
  return sent;
}

/** The headers handed back to the browser, every `Set-Cookie` included. */
export function relayResponseHeaders(answer: Headers): Headers {
  const back = new Headers({ 'cache-control': 'no-store' });
  for (const name of RESPONSE_HEADERS) {
    const value = answer.get(name);
    if (value !== null) back.set(name, value);
  }
  for (const cookie of answer.getSetCookie()) back.append('set-cookie', cookie);
  return back;
}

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
 * The request body, or null as soon as it passes `limit`. A chunked body names no length, so it is
 * read piece by piece and dropped at the limit rather than held whole first (security review of
 * Phase 2).
 */
export async function readCapped(request: Request, limit: number): Promise<ArrayBuffer | null> {
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const whole = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    whole.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return whole.buffer;
}

/** Passes one device call to the API and its answer back. */
export async function relayDeviceCall(
  request: Request,
  route: DeviceRoute,
  fetchApi: typeof fetch = fetch,
): Promise<Response> {
  const path = deviceRoutePath(route);
  if (!path) return problem(404, 'NOT_FOUND', 'Not found');

  let body: ArrayBuffer | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const limit = relayBodyLimit(route);
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (declared > limit) {
      return problem(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
    }
    const read = await readCapped(request, limit);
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
    });
  } catch {
    return problem(502, 'API_UNREACHABLE', 'The API could not be reached');
  }
  const empty = answer.status === 204 || answer.status === 304;
  return new Response(empty ? null : await answer.arrayBuffer(), {
    status: answer.status,
    headers: relayResponseHeaders(answer.headers),
  });
}
