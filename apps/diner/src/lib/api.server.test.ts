import { headers } from 'next/headers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { deviceCookies, serverApiClient } from './api.server';

const env = vi.hoisted(() => ({
  API_PUBLIC_URL: 'http://api.test',
  DINER_PUBLIC_URL: 'https://menu.radd.test/some/path',
  CLIENT_IP_HEADER: undefined as string | undefined,
}));

vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('@radd/config/env', () => ({ loadEnv: () => env }));

const ID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';

async function sentHeaders(incoming: HeadersInit): Promise<Headers> {
  vi.mocked(headers).mockResolvedValue(new Headers(incoming));
  const fetch = vi.fn((_request: Request) => Promise.resolve(Response.json({ status: 'ok' })));
  vi.stubGlobal('fetch', fetch);
  await (await serverApiClient()).GET('/v1/health/live');
  const request = fetch.mock.calls[0]?.[0];
  if (!request) throw new Error('no request was sent');
  expect(request.url).toBe('http://api.test/v1/health/live');
  return request.headers;
}

afterEach(() => {
  vi.unstubAllGlobals();
  env.CLIENT_IP_HEADER = undefined;
});

describe('serverApiClient', () => {
  it('forwards the page request ID to the API', async () => {
    expect((await sentHeaders({ 'x-request-id': ID })).get('x-request-id')).toBe(ID);
  });

  it('sends no request ID header when the page has none', async () => {
    expect((await sentHeaders({})).has('x-request-id')).toBe(false);
  });

  it("sends the diner's own origin, never the browser's (ADR-045)", async () => {
    const sent = await sentHeaders({ origin: 'https://evil.example' });
    expect(sent.get('origin')).toBe('https://menu.radd.test');
  });

  it("forwards the diner's address only in the configured header (ADR-049)", async () => {
    const incoming = { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' };
    expect((await sentHeaders(incoming)).has('cf-connecting-ip')).toBe(false);

    env.CLIENT_IP_HEADER = 'cf-connecting-ip';
    const sent = await sentHeaders(incoming);
    expect(sent.get('cf-connecting-ip')).toBe('203.0.113.7');
    expect(sent.has('x-forwarded-for')).toBe(false);
    expect((await sentHeaders({})).has('cf-connecting-ip')).toBe(false);
  });

  it("forwards the phone's device cookie and no other cookie (P3-T09)", async () => {
    const sent = await sentHeaders({
      cookie: 'radd.session_token=secret; rm_dev=abc.def; theme=dark',
    });
    expect(sent.get('cookie')).toBe('rm_dev=abc.def');
    expect((await sentHeaders({ cookie: 'radd.session_token=secret' })).has('cookie')).toBe(false);
    expect((await sentHeaders({})).has('cookie')).toBe(false);
  });
});

describe('deviceCookies', () => {
  it('keeps every rm_dev pair and nothing else', () => {
    expect(deviceCookies('rm_dev=a.b; x=1;rm_dev=c.d')).toBe('rm_dev=a.b; rm_dev=c.d');
    expect(deviceCookies('rm_devx=a; xrm_dev=b')).toBeUndefined();
    expect(deviceCookies(null)).toBeUndefined();
    expect(deviceCookies('')).toBeUndefined();
  });
});
