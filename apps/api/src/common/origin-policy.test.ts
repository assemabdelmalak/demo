import { describe, expect, it } from 'vitest';

import { allowedOriginsFor, originPolicyFrom, originRefusal, policyPath } from './origin-policy';

const policy = originPolicyFrom({
  CONSOLE_PUBLIC_URL: 'https://app.radd.test/',
  DINER_PUBLIC_URL: 'https://m.radd.test',
  API_ORIGIN: 'https://api.radd.test/v1/auth',
});
const CONSOLE = 'https://app.radd.test';
const DINER = 'https://m.radd.test';
const API = 'https://api.radd.test';

function request(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  route?: string,
) {
  return { method, url, headers, routeOptions: { url: route } };
}

const COOKIE = { cookie: 'radd.session_token=abc' };

describe('originPolicyFrom', () => {
  it('reduces each configured URL to its origin', () => {
    expect(policy).toEqual({ console: CONSOLE, diner: DINER, api: API });
  });
});

describe('allowedOriginsFor', () => {
  it('lets the diner and the console use /v1/public/*', () => {
    expect(allowedOriginsFor('/v1/public/menus/:rid/versions/:v', policy)).toEqual([
      DINER,
      CONSOLE,
    ]);
    expect(allowedOriginsFor('/v1/public', policy)).toEqual([DINER, CONSOLE]);
  });

  it('keeps every other route to the console, account routes and the PIN switch included', () => {
    for (const path of [
      '/v1/restaurants/:rid',
      '/v1/auth/*',
      '/v1/staff-devices/:id/switch',
      '/v1/publicity',
      '/v1/menu/public/x',
      '/',
    ]) {
      expect(allowedOriginsFor(path, policy), path).toEqual([CONSOLE]);
    }
  });

  it('keeps Bull Board to the API origin its own page runs on', () => {
    expect(allowedOriginsFor('/v1/admin/queues', policy)).toEqual([API]);
    expect(allowedOriginsFor('/v1/admin/queues/api/queues/:queueName/pause', policy)).toEqual([
      API,
    ]);
    expect(allowedOriginsFor('/v1/admin/orgs', policy)).toEqual([CONSOLE]);
  });
});

describe('policyPath', () => {
  it("uses the matched route's template, so the URL's spelling cannot change the rule", () => {
    expect(policyPath(request('POST', '/v1/%70ublic/x', {}, '/v1/restaurants/:rid'))).toBe(
      '/v1/restaurants/:rid',
    );
  });

  it("falls back to the URL's path for preflights and unmatched requests", () => {
    expect(policyPath(request('OPTIONS', '/v1/public/x?y=1', {}, '*'))).toBe('/v1/public/x');
    expect(policyPath(request('POST', '/v1/nowhere?q=1'))).toBe('/v1/nowhere');
  });
});

describe('originRefusal', () => {
  const write = (origin: string | undefined, route: string, headers = COOKIE) =>
    originRefusal(
      request('POST', route, origin === undefined ? headers : { ...headers, origin }, route),
      policy,
    );

  it('lets the console write anywhere outside Bull Board', () => {
    expect(write(CONSOLE, '/v1/restaurants/:rid')).toBeNull();
    expect(write(CONSOLE, '/v1/auth/*')).toBeNull();
    expect(write(CONSOLE, '/v1/public/sessions/:id/join')).toBeNull();
  });

  it('lets the diner write to public routes only', () => {
    expect(write(DINER, '/v1/public/sessions/:id/join')).toBeNull();
    expect(write(DINER, '/v1/restaurants/:rid')).toMatchObject({
      code: 'FORBIDDEN',
      detail: 'Cross-origin request refused',
    });
    expect(write(DINER, '/v1/auth/*')).toMatchObject({ code: 'FORBIDDEN' });
    expect(write(DINER, '/v1/staff-devices/:id/switch')).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses a missing, empty or null Origin when a cookie is sent', () => {
    for (const origin of [undefined, '', 'null']) {
      expect(write(origin, '/v1/restaurants/:rid'), String(origin)).toMatchObject({
        code: 'FORBIDDEN',
        detail: 'Origin header required',
      });
    }
  });

  it('refuses look-alike origins', () => {
    for (const origin of [
      'https://evil.example',
      'https://app.radd.test.evil.example',
      'http://app.radd.test',
      'https://app.radd.test:8443',
      'https://APP.radd.test/',
    ]) {
      expect(write(origin, '/v1/restaurants/:rid'), origin).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('checks every write method', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(
        originRefusal(request(method, '/v1/x', { ...COOKIE, origin: DINER }, '/v1/x'), policy),
        method,
      ).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('leaves reads and preflights alone', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(
        originRefusal(request(method, '/v1/x', { ...COOKIE, origin: DINER }, '/v1/x'), policy),
      ).toBeNull();
    }
  });

  it('leaves requests without cookies alone: nobody can act in their name', () => {
    expect(write(undefined, '/v1/restaurants/:rid', {} as typeof COOKIE)).toBeNull();
    expect(write('https://evil.example', '/v1/x', { cookie: '  ' })).toBeNull();
  });
});
