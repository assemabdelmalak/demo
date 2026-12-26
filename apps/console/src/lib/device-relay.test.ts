import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  deviceRoutePath,
  FLOOR_RELAY_BODY_LIMIT_BYTES,
  readCapped,
  RELAY_BODY_LIMIT_BYTES,
  relayBodyLimit,
  relayDeviceCall,
  relayRequestHeaders,
  relayResponseHeaders,
} from './device-relay.server';

const env = {
  API_PUBLIC_URL: 'http://api.test',
  CONSOLE_PUBLIC_URL: 'http://app.test',
  CLIENT_IP_HEADER: undefined as string | undefined,
};
vi.mock('@radd/config/env', () => ({ loadEnv: () => env }));

const DEVICE = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
const RESTAURANT = '0199f2a4-5b6c-7d8e-9f01-000000000001';

afterEach(() => {
  env.CLIENT_IP_HEADER = undefined;
});

describe('deviceRoutePath', () => {
  it('builds the three API paths', () => {
    expect(deviceRoutePath({ kind: 'register', restaurantId: RESTAURANT })).toBe(
      `/v1/restaurants/${RESTAURANT}/staff-devices`,
    );
    expect(deviceRoutePath({ kind: 'members', deviceId: DEVICE })).toBe(
      `/v1/staff-devices/${DEVICE}/members`,
    );
    expect(deviceRoutePath({ kind: 'switch', deviceId: DEVICE.toUpperCase() })).toBe(
      `/v1/staff-devices/${DEVICE}/switch`,
    );
  });

  it('builds the live floor’s four API paths (P4-T09.a)', () => {
    const base = `/v1/restaurants/${RESTAURANT}`;
    expect(deviceRoutePath({ kind: 'live', restaurantId: RESTAURANT })).toBe(`${base}/live`);
    expect(
      deviceRoutePath({ kind: 'decide', restaurantId: RESTAURANT, roundId: DEVICE.toUpperCase() }),
    ).toBe(`${base}/rounds/${DEVICE}/decide`);
    expect(deviceRoutePath({ kind: 'line', restaurantId: RESTAURANT, itemId: DEVICE })).toBe(
      `${base}/session-items/${DEVICE}`,
    );
    expect(deviceRoutePath({ kind: 'remove-line', restaurantId: RESTAURANT, itemId: DEVICE })).toBe(
      `${base}/session-items/${DEVICE}/remove`,
    );
  });

  it('builds a table detail’s API paths (P4-T09.b)', () => {
    const base = `/v1/restaurants/${RESTAURANT}`;
    expect(deviceRoutePath({ kind: 'staff-menu', restaurantId: RESTAURANT })).toBe(
      `${base}/live/menu`,
    );
    expect(
      deviceRoutePath({
        kind: 'session',
        restaurantId: RESTAURANT,
        sessionId: DEVICE.toUpperCase(),
      }),
    ).toBe(`${base}/sessions/${DEVICE}`);
    for (const action of ['guests', 'items', 'transfer'] as const) {
      expect(
        deviceRoutePath({ kind: 'session', restaurantId: RESTAURANT, sessionId: DEVICE, action }),
      ).toBe(`${base}/sessions/${DEVICE}/${action}`);
    }
    for (const action of ['move', 'shares', 'void'] as const) {
      expect(
        deviceRoutePath({ kind: 'line-action', restaurantId: RESTAURANT, itemId: DEVICE, action }),
      ).toBe(`${base}/session-items/${DEVICE}/${action}`);
    }
  });

  it('builds the paths to close a table and remove, let in or reopen for a person (P4-T12, ADR-059, ADR-070)', () => {
    const base = `/v1/restaurants/${RESTAURANT}`;
    expect(
      deviceRoutePath({
        kind: 'session',
        restaurantId: RESTAURANT,
        sessionId: DEVICE,
        action: 'close',
      }),
    ).toBe(`${base}/sessions/${DEVICE}/close`);
    for (const action of ['remove', 'approve', 'reopen'] as const) {
      expect(
        deviceRoutePath({
          kind: 'person',
          restaurantId: RESTAURANT,
          sessionId: DEVICE,
          participantId: DEVICE.toUpperCase(),
          action,
        }),
      ).toBe(`${base}/sessions/${DEVICE}/participants/${DEVICE}/${action}`);
    }
    for (const id of ['..', `${DEVICE}/..`, '%2e%2e', '']) {
      expect(
        deviceRoutePath({
          kind: 'person',
          restaurantId: RESTAURANT,
          sessionId: DEVICE,
          participantId: id,
          action: 'approve',
        }),
      ).toBeNull();
    }
  });

  it('builds the bill’s paths (P5-T03.b, P5-T04.b)', () => {
    const actions = [
      'bill',
      'bill-request',
      'reopen',
      'split-mode',
      'payments',
      'receipt.pdf',
    ] as const;
    for (const action of actions) {
      expect(
        deviceRoutePath({ kind: 'session', restaurantId: RESTAURANT, sessionId: DEVICE, action }),
      ).toBe(`/v1/restaurants/${RESTAURANT}/sessions/${DEVICE}/${action}`);
      expect(
        deviceRoutePath({ kind: 'session', restaurantId: RESTAURANT, sessionId: '..', action }),
      ).toBeNull();
    }
  });

  it('builds the kitchen display’s paths (P4-T10)', () => {
    const base = `/v1/restaurants/${RESTAURANT}`;
    expect(deviceRoutePath({ kind: 'kitchen', restaurantId: RESTAURANT })).toBe(`${base}/kitchen`);
    expect(deviceRoutePath({ kind: 'bump', restaurantId: RESTAURANT, roundId: DEVICE })).toBe(
      `${base}/rounds/${DEVICE}/bump`,
    );
    for (const action of ['kitchen-status', 'served'] as const) {
      expect(
        deviceRoutePath({ kind: 'line-action', restaurantId: RESTAURANT, itemId: DEVICE, action }),
      ).toBe(`${base}/session-items/${DEVICE}/${action}`);
    }
    for (const id of ['..', `${DEVICE}/..`, '%2e%2e', '']) {
      expect(deviceRoutePath({ kind: 'kitchen', restaurantId: id })).toBeNull();
      expect(deviceRoutePath({ kind: 'bump', restaurantId: RESTAURANT, roundId: id })).toBeNull();
      expect(deviceRoutePath({ kind: 'bump', restaurantId: id, roundId: DEVICE })).toBeNull();
    }
  });

  it('builds the floor’s waiter call paths (P4-T11)', () => {
    const base = `/v1/restaurants/${RESTAURANT}`;
    for (const action of ['ack', 'resolve'] as const) {
      expect(
        deviceRoutePath({ kind: 'call', restaurantId: RESTAURANT, callId: DEVICE, action }),
      ).toBe(`${base}/waiter-calls/${DEVICE}/${action}`);
    }
    for (const id of ['..', `${DEVICE}/..`, '%2e%2e', '']) {
      expect(
        deviceRoutePath({ kind: 'call', restaurantId: RESTAURANT, callId: id, action: 'ack' }),
      ).toBeNull();
      expect(
        deviceRoutePath({ kind: 'call', restaurantId: id, callId: DEVICE, action: 'resolve' }),
      ).toBeNull();
    }
  });

  it('refuses anything that is not a UUID, so no other API path can be reached', () => {
    for (const id of ['..', '../members', `${DEVICE}/..`, '%2e%2e', '', 'abc']) {
      expect(deviceRoutePath({ kind: 'switch', deviceId: id })).toBeNull();
      expect(deviceRoutePath({ kind: 'register', restaurantId: id })).toBeNull();
      expect(deviceRoutePath({ kind: 'live', restaurantId: id })).toBeNull();
      expect(deviceRoutePath({ kind: 'decide', restaurantId: RESTAURANT, roundId: id })).toBeNull();
      expect(deviceRoutePath({ kind: 'decide', restaurantId: id, roundId: DEVICE })).toBeNull();
      expect(deviceRoutePath({ kind: 'line', restaurantId: RESTAURANT, itemId: id })).toBeNull();
      expect(
        deviceRoutePath({ kind: 'remove-line', restaurantId: RESTAURANT, itemId: id }),
      ).toBeNull();
      expect(deviceRoutePath({ kind: 'staff-menu', restaurantId: id })).toBeNull();
      expect(
        deviceRoutePath({ kind: 'session', restaurantId: RESTAURANT, sessionId: id }),
      ).toBeNull();
      expect(
        deviceRoutePath({ kind: 'line-action', restaurantId: id, itemId: DEVICE, action: 'void' }),
      ).toBeNull();
    }
  });

  it('lets a decision be larger than a device call', () => {
    expect(relayBodyLimit({ kind: 'switch', deviceId: DEVICE })).toBe(RELAY_BODY_LIMIT_BYTES);
    expect(relayBodyLimit({ kind: 'decide', restaurantId: RESTAURANT, roundId: DEVICE })).toBe(
      FLOOR_RELAY_BODY_LIMIT_BYTES,
    );
  });
});

describe('relayRequestHeaders', () => {
  it("passes the browser's own Origin and only the API's cookies", () => {
    const sent = relayRequestHeaders(
      new Headers({
        origin: 'https://evil.example',
        cookie:
          'NEXT_LOCALE=ar; radd_device=tok; radd-local.session_token=s; radd_console_theme=dark; xradd_device=no',
        'content-type': 'application/json',
        'idempotency-key': 'k1',
        'x-request-id': 'rid',
        'x-forwarded-for': '6.6.6.6',
        authorization: 'Bearer nope',
      }),
    );
    // The API judges the real caller's Origin (ADR-045); the relay never substitutes its own.
    expect(sent.get('origin')).toBe('https://evil.example');
    expect(sent.get('cookie')).toBe('radd_device=tok; radd-local.session_token=s');
    expect(sent.get('content-type')).toBe('application/json');
    expect(sent.get('idempotency-key')).toBe('k1');
    expect(sent.get('x-request-id')).toBe('rid');
    expect(sent.has('x-forwarded-for')).toBe(false);
    expect(sent.has('authorization')).toBe(false);
  });

  it('sends no Origin or cookie when the browser sent none', () => {
    const sent = relayRequestHeaders(new Headers({ cookie: 'NEXT_LOCALE=en' }));
    expect(sent.has('origin')).toBe(false);
    expect(sent.has('cookie')).toBe(false);
  });

  it('passes the edge-set client IP header only when one is configured', () => {
    const incoming = new Headers({ 'cf-connecting-ip': '203.0.113.7' });
    expect(relayRequestHeaders(incoming).has('cf-connecting-ip')).toBe(false);
    expect(relayRequestHeaders(incoming, 'cf-connecting-ip').get('cf-connecting-ip')).toBe(
      '203.0.113.7',
    );
  });
});

describe('relayResponseHeaders', () => {
  it('hands back every Set-Cookie and the listed headers only', () => {
    const answer = new Headers();
    answer.append('set-cookie', 'radd_device=tok; Path=/; HttpOnly; SameSite=Lax');
    answer.append('set-cookie', 'radd-local.session_token=s; Path=/; HttpOnly');
    answer.set('content-type', 'application/json');
    answer.set('retry-after', '30');
    answer.set('idempotent-replayed', 'true');
    answer.set('content-disposition', 'inline; filename="receipt.pdf"');
    answer.set('access-control-allow-origin', 'http://app.test');
    const back = relayResponseHeaders(answer);
    expect(back.getSetCookie()).toEqual([
      'radd_device=tok; Path=/; HttpOnly; SameSite=Lax',
      'radd-local.session_token=s; Path=/; HttpOnly',
    ]);
    expect(back.get('retry-after')).toBe('30');
    expect(back.get('content-disposition')).toBe('inline; filename="receipt.pdf"');
    expect(back.get('idempotent-replayed')).toBe('true');
    expect(back.get('cache-control')).toBe('no-store');
    expect(back.has('access-control-allow-origin')).toBe(false);
  });
});

describe('relayDeviceCall', () => {
  it('sends the call to the API and returns its answer', async () => {
    env.CLIENT_IP_HEADER = 'cf-connecting-ip';
    const fetchApi = vi.fn((_url: URL, _init: RequestInit) => {
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', 'radd-local.session_token=s; Path=/; HttpOnly');
      return Promise.resolve(new Response('{"memberId":"m"}', { status: 200, headers }));
    });
    const request = new Request(`http://app.test/v1/staff-devices/${DEVICE}/switch`, {
      method: 'POST',
      headers: {
        origin: 'http://app.test',
        'content-type': 'application/json',
        cookie: 'radd_device=tok',
        'cf-connecting-ip': '203.0.113.7',
      },
      body: JSON.stringify({ memberId: 'm', pin: '2580' }),
    });
    const response = await relayDeviceCall(
      request,
      { kind: 'switch', deviceId: DEVICE },
      fetchApi as unknown as typeof fetch,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ memberId: 'm' });
    expect(response.headers.getSetCookie()).toEqual([
      'radd-local.session_token=s; Path=/; HttpOnly',
    ]);
    const [url, init] = fetchApi.mock.calls[0] ?? [];
    expect(String(url)).toBe(`http://api.test/v1/staff-devices/${DEVICE}/switch`);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    const headers = new Headers(init?.headers);
    expect(headers.get('cookie')).toBe('radd_device=tok');
    expect(headers.get('origin')).toBe('http://app.test');
    expect(headers.get('cf-connecting-ip')).toBe('203.0.113.7');
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(
      '{"memberId":"m","pin":"2580"}',
    );
  });

  it('hands a bill’s PDF back byte for byte, with nothing kept (P5-T04.b)', async () => {
    // Bytes that are not text, so a relay that read them as text would change them.
    const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0xfe, 0x80, 0x0a]);
    const fetchApi = vi.fn((_url: URL, _init: RequestInit) =>
      Promise.resolve(
        new Response(pdf, {
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': 'inline; filename="receipt.pdf"',
          },
        }),
      ),
    );
    const path = `/v1/restaurants/${RESTAURANT}/sessions/${DEVICE}/receipt.pdf`;
    const response = await relayDeviceCall(
      new Request(`http://app.test${path}`),
      {
        kind: 'session',
        restaurantId: RESTAURANT,
        sessionId: DEVICE,
        action: 'receipt.pdf',
      },
      fetchApi as unknown as typeof fetch,
    );
    expect(String(fetchApi.mock.calls[0]?.[0])).toBe(`http://api.test${path}`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe('inline; filename="receipt.pdf"');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 404 for an ID that is not a UUID without calling the API', async () => {
    const fetchApi = vi.fn();
    const response = await relayDeviceCall(
      new Request('http://app.test/v1/staff-devices/x/members'),
      { kind: 'members', deviceId: '..' },
      fetchApi,
    );
    expect(response.status).toBe(404);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it('refuses a body over the limit', async () => {
    const fetchApi = vi.fn();
    const response = await relayDeviceCall(
      new Request(`http://app.test/v1/staff-devices/${DEVICE}/switch`, {
        method: 'POST',
        body: 'x'.repeat(RELAY_BODY_LIMIT_BYTES + 1),
      }),
      { kind: 'switch', deviceId: DEVICE },
      fetchApi,
    );
    expect(response.status).toBe(413);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  // Security review of Phase 2: a chunked body names no length, so the cap applies while reading.
  it('refuses a chunked body over the limit without reading it all', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const fetchApi = vi.fn();
    const response = await relayDeviceCall(
      new Request(`http://app.test/v1/staff-devices/${DEVICE}/switch`, {
        method: 'POST',
        body: endless,
        duplex: 'half',
      } as RequestInit),
      { kind: 'switch', deviceId: DEVICE },
      fetchApi,
    );
    expect(response.status).toBe(413);
    expect(fetchApi).not.toHaveBeenCalled();
    expect(sent).toBeLessThanOrEqual(RELAY_BODY_LIMIT_BYTES + 3 * 1024);
  });

  it('answers 502 when the API cannot be reached', async () => {
    const fetchApi = vi.fn(() => Promise.reject(new Error('down')));
    const response = await relayDeviceCall(
      new Request(`http://app.test/v1/staff-devices/${DEVICE}/members`),
      { kind: 'members', deviceId: DEVICE },
      fetchApi,
    );
    expect(response.status).toBe(502);
  });

  it('passes a 204 on without a body', async () => {
    const fetchApi = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const response = await relayDeviceCall(
      new Request(`http://app.test/v1/staff-devices/${DEVICE}/members`),
      { kind: 'members', deviceId: DEVICE },
      fetchApi,
    );
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });
});

describe('readCapped', () => {
  it('returns the whole body up to the limit, and an empty one when there is none', async () => {
    const body = await readCapped(
      new Request('http://app.test/', { method: 'POST', body: 'abc' }),
      3,
    );
    expect(new TextDecoder().decode(body ?? undefined)).toBe('abc');
    expect(
      await readCapped(new Request('http://app.test/', { method: 'POST', body: 'abcd' }), 3),
    ).toBeNull();
    expect((await readCapped(new Request('http://app.test/'), 3))?.byteLength).toBe(0);
  });
});
