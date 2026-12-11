import { type ApiClient } from '@radd/api-client';
import { createApiClient } from '@radd/api-client/react';

let client: ApiClient | undefined;

/**
 * The client for a shared tablet's device calls (register, members, switch). They go to the
 * console's own address, which relays them to the API (`app/v1/…`, P2-T11.c, ADR-026), so the
 * device cookie is kept on the console's host and reaches the console's server with every page.
 * Every other call still goes straight to the API.
 */
export function deviceApiClient(): ApiClient {
  client ??= createApiClient({ baseUrl: window.location.origin });
  return client;
}
