import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  relaySocketCall,
  SOCKET_RELAY_BODY_LIMIT_BYTES,
  socketRelayPath,
} from './socket-relay.server';

const env = {
  API_PUBLIC_URL: 'http://api.test',
  CONSOLE_PUBLIC_URL: 'http://app.test',
  CLIENT_IP_HEADER: undefined as string | undefined,
};
vi.mock('@radd/config/env', () => ({ loadEnv: () => env }));

afterEach(() => {
  vi.restoreAllMocks();
});

const params = (query: string) => new URLSearchParams(query);

describe('socketRelayPath', () => {
  it('passes Engine.IO polling requests on to the API’s socket path', () => {
    expect(socketRelayPath(params('EIO=4&transport=polling&t=PxQ1a'))).toBe(
      '/socket.io/?EIO=4&transport=polling&t=PxQ1a',
    );
    expect(socketRelayPath(params('EIO=4&transport=polling&t=x&sid=a_B-9'))).toBe(
      '/socket.io/?EIO=4&transport=polling&sid=a_B-9&t=x',
    );
  });

  it('refuses WebSockets, other protocols and anything else in the query', () => {
    for (const query of [
      '',
      'EIO=4&transport=websocket',
      'EIO=3&transport=polling',
      'EIO=4&transport=polling&j=1',
      'EIO=4&transport=polling&sid=a&sid=b',
      'EIO=4&transport=polling&sid=../../v1',
      `EIO=4&transport=polling&t=${'x'.repeat(65)}`,
    ]) {
      expect(socketRelayPath(params(query)), query).toBeNull();
    }
  });
});

describe('relaySocketCall', () => {
  const answer = () =>
    new Response('0{"sid":"abc"}', {
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=UTF-8',
        'set-cookie': 'io=abc; Path=/',
        'x-powered-by': 'secret',
      },
    });

  it('relays a poll with the API cookies only and hands back the answer', async () => {
    const fetchApi = vi.fn<typeof fetch>(() => Promise.resolve(answer()));
    const request = new Request('http://app.test/socket.io?EIO=4&transport=polling&t=1', {
      headers: {
        cookie: 'radd_device=dev; theme=dark; better-auth.session_token=s',
        'x-forwarded-for': '1.2.3.4',
      },
    });
    const res = await relaySocketCall(request, fetchApi);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('0{"sid":"abc"}');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-powered-by')).toBeNull();
    const [target, init] = fetchApi.mock.calls[0] ?? [];
    expect(target).toEqual(new URL('http://api.test/socket.io/?EIO=4&transport=polling&t=1'));
    const sent = new Headers(init?.headers);
    expect(sent.get('x-forwarded-for')).toBeNull();
    expect(sent.get('cookie')).not.toContain('theme=dark');
    expect(init?.signal).toBe(request.signal);
  });

  it('refuses a WebSocket upgrade and a body over the cap without calling the API', async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const ws = await relaySocketCall(
      new Request('http://app.test/socket.io?EIO=4&transport=websocket'),
      fetchApi,
    );
    expect(ws.status).toBe(400);
    const big = await relaySocketCall(
      new Request('http://app.test/socket.io?EIO=4&transport=polling&sid=a', {
        method: 'POST',
        body: 'x'.repeat(SOCKET_RELAY_BODY_LIMIT_BYTES + 1),
      }),
      fetchApi,
    );
    expect(big.status).toBe(413);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it('answers 502 when the API cannot be reached', async () => {
    const fetchApi = vi.fn<typeof fetch>(() => Promise.reject(new Error('down')));
    const res = await relaySocketCall(
      new Request('http://app.test/socket.io?EIO=4&transport=polling'),
      fetchApi,
    );
    expect(res.status).toBe(502);
  });
});
