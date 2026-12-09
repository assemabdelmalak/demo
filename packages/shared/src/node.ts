import { createHash, createHmac } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import { type IncomingMessage } from 'node:http';

import { allergenBasisCanonical, type AllergenBasisInput } from './allergens.js';
import { normalizeRequestId, REQUEST_ID_HEADER } from './ids.js';

let assigning = false;

/**
 * Node servers only. Gives every incoming request its `x-request-id` the moment Node starts
 * handling it, before anything reads the headers. Sentry copies them when the request is emitted,
 * before Next's proxy or Fastify run, so an ID minted later never reached the server's spans and
 * a page request could not be matched to the API calls it made (ADR-019). The proxy and the API
 * then keep this ID. Safe to call more than once.
 */
export function assignRequestIds(): void {
  if (assigning) return;
  assigning = true;
  subscribe('http.server.request.start', (message) => {
    const { request } = message as { request: IncomingMessage };
    request.headers[REQUEST_ID_HEADER] = normalizeRequestId(request.headers[REQUEST_ID_HEADER]);
  });
}

/**
 * Whether to trace a request, decided from its ID: every service that sees the same
 * `x-request-id` (a Next server and the API calls it forwards it on) gets the same answer, so a
 * kept page trace has its API spans too. The hash is keyed with a server secret, so a client that
 * picks its own IDs cannot predict or force the outcome (ADR-019).
 */
export function requestIdSampler(secret: string, rate: number): (requestId: string) => boolean {
  const threshold = rate * 2 ** 32;
  return (requestId) =>
    createHmac('sha256', secret).update(requestId).digest().readUInt32BE(0) < threshold;
}

/**
 * The fingerprint a dish's allergen confirmation is bound to (ADR-039): SHA-256 of
 * `allergenBasisCanonical`, in hex. Confirming stores it; any write that changes the basis
 * recomputes it and clears a confirmation whose fingerprint no longer matches. Servers only (it
 * uses `node:crypto`); the console reads the dish's current fingerprint from the API.
 */
export function allergenBasisHash(basis: AllergenBasisInput): string {
  return createHash('sha256').update(allergenBasisCanonical(basis)).digest('hex');
}
