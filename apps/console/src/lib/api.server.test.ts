import { headers } from 'next/headers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authCookieHeader, hasSessionCookie, serverApiClient } from './api.server';

vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('@radd/config/env', () => ({
  loadEnv: () => ({ API_PUBLIC_URL: 'http://api.test', CONSOLE_PUBLIC_URL: 'http://app.test/' }),
}));

const ID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';

async function sentHeaders(
  incoming: HeadersInit,
  method: 'GET' | 'POST' = 'GET',
): Promise<Headers> {
  vi.mocked(headers).mockResolvedValue(new Headers(incoming));
  const fetch = vi.fn((_request: Request) => Promise.resolve(Response.json({ status: 'ok' })));
  vi.stubGlobal('fetch', fetch);
  const client = await serverApiClient();
  if (method === 'GET') await client.GET('/v1/health/live');
  else await client.POST('/v1/organizations', { body: { name: 'x' } } as never);
  const request = fetch.mock.calls[0]?.[0];
  if (!request) throw new Error('no request was sent');
  expect(request.url).toBe(
    method === 'GET' ? 'http://api.test/v1/health/live' : 'http://api.test/v1/organizations',
  );
  return request.headers;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('serverApiClient', () => {
  it('forwards the page request ID to the API', async () => {
    expect((await sentHeaders({ 'x-request-id': ID })).get('x-request-id')).toBe(ID);
  });

  it('sends no request ID header when the page has none', async () => {
    expect((await sentHeaders({})).has('x-request-id')).toBe(false);
  });

  // ADR-045: the API refuses a cookie-carrying write without an allowed Origin, and Node's fetch
  // sends none of its own.
  it("names the console's own origin, never the page request's", async () => {
    const write = await sentHeaders(
      { origin: 'https://evil.example', cookie: 'radd-local.session_token=a' },
      'POST',
    );
    expect(write.get('origin')).toBe('http://app.test');
    expect((await sentHeaders({})).get('origin')).toBe('http://app.test');
  });
});

describe('session cookie forwarding', () => {
  it('forwards only Better Auth cookies, in every environment spelling', async () => {
    const sent = await sentHeaders({
      cookie:
        'NEXT_LOCALE=ar; radd_console_theme=dark; radd-local.session_token=abc.def; __Secure-radd.session_token=x; radd-staging.two_factor=y; other=z',
    });
    expect(sent.get('cookie')).toBe(
      'radd-local.session_token=abc.def; __Secure-radd.session_token=x; radd-staging.two_factor=y',
    );
  });

  it('sends no cookie header when the page has no session cookie', async () => {
    expect((await sentHeaders({ cookie: 'NEXT_LOCALE=en' })).has('cookie')).toBe(false);
    expect((await sentHeaders({})).has('cookie')).toBe(false);
  });

  // P2-T11.c: a shared tablet's device cookie lives on the console's host, and the API accepts
  // its PIN session only together with it (ADR-026).
  it("forwards a shared tablet's device cookie in both spellings", () => {
    expect(authCookieHeader('NEXT_LOCALE=ar; radd_device=t1; radd-local.session_token=s')).toBe(
      'radd_device=t1; radd-local.session_token=s',
    );
    expect(authCookieHeader('__Host-radd_device=t2')).toBe('__Host-radd_device=t2');
    expect(authCookieHeader('__Secure-radd_device=x; radd_devices=y; xradd_device=z')).toBeNull();
  });

  it('ignores look-alike names', () => {
    expect(authCookieHeader('raddx.session_token=1; radd-.x=2; xradd.session_token=3')).toBeNull();
    expect(authCookieHeader('radd.session_token=1')).toBe('radd.session_token=1');
    expect(authCookieHeader(null)).toBeNull();
  });
});

describe('hasSessionCookie', () => {
  it('finds a Better Auth session cookie in every environment spelling', () => {
    expect(hasSessionCookie('NEXT_LOCALE=ar; radd-local.session_token=s')).toBe(true);
    expect(hasSessionCookie('__Secure-radd.session_token=s')).toBe(true);
    expect(hasSessionCookie('radd-staging.session_token=s; radd_device=t')).toBe(true);
  });

  it('is false for a device cookie, other cookies, look-alikes or none', () => {
    expect(hasSessionCookie('radd_device=t; radd-local.two_factor=x')).toBe(false);
    expect(hasSessionCookie('xradd.session_token=s; NEXT_LOCALE=en')).toBe(false);
    expect(hasSessionCookie('')).toBe(false);
    expect(hasSessionCookie(null)).toBe(false);
  });
});
