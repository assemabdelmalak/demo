import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { isUuidV7 } from '@radd/shared';

import { proxy } from './proxy';

const forwarded = (response: Response) => response.headers.get('x-middleware-request-x-request-id');

describe('proxy request IDs', () => {
  it('mints an ID and puts it on both the forwarded request and the response', () => {
    const response = proxy(new NextRequest('http://localhost/'));
    const id = response.headers.get('x-request-id');
    expect(isUuidV7(id)).toBe(true);
    expect(forwarded(response)).toBe(id);
  });

  it('keeps a valid incoming ID', () => {
    const id = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
    const response = proxy(
      new NextRequest('http://localhost/', { headers: { 'x-request-id': id } }),
    );
    expect(response.headers.get('x-request-id')).toBe(id);
    expect(forwarded(response)).toBe(id);
  });

  it('replaces an invalid incoming ID', () => {
    const response = proxy(
      new NextRequest('http://localhost/', { headers: { 'x-request-id': 'forged-id' } }),
    );
    expect(isUuidV7(response.headers.get('x-request-id'))).toBe(true);
  });
});

describe('proxy request path', () => {
  const forwardedPath = (response: Response) =>
    response.headers.get('x-middleware-request-x-radd-path');

  it('passes the path and query to server components', () => {
    expect(forwardedPath(proxy(new NextRequest('http://localhost/r/x/team?page=2')))).toBe(
      '/r/x/team?page=2',
    );
  });

  it('overwrites a value the client sent', () => {
    const response = proxy(
      new NextRequest('http://localhost/menu', { headers: { 'x-radd-path': '//evil.example' } }),
    );
    expect(forwardedPath(response)).toBe('/menu');
  });
});

describe('proxy last restaurant (ADR-036)', () => {
  const RID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
  const setCookie = (response: Response) => response.headers.get('set-cookie') ?? '';

  it('remembers the restaurant of an owner page, readable by the server only', () => {
    const cookie = setCookie(
      proxy(new NextRequest(`http://localhost/r/${RID.toUpperCase()}/team`)),
    );
    expect(cookie).toContain(`radd_console_restaurant=${RID}`);
    expect(cookie.toLowerCase()).toContain('httponly');
    expect(cookie.toLowerCase()).toContain('samesite=lax');
    expect(cookie.toLowerCase()).toContain('path=/');
    expect(cookie.toLowerCase()).not.toContain('secure');
  });

  it('marks the cookie Secure over HTTPS', () => {
    const cookie = setCookie(proxy(new NextRequest(`https://app.radd.test/r/${RID}/menu`)));
    expect(cookie.toLowerCase()).toContain('secure');
  });

  it('leaves other pages, malformed IDs, prefetches and an unchanged value alone', () => {
    for (const request of [
      new NextRequest('http://localhost/floor'),
      new NextRequest('http://localhost/r/not-an-id/menu'),
      new NextRequest(`http://localhost/r/${RID}/menu`, {
        headers: { 'next-router-prefetch': '1' },
      }),
      new NextRequest(`http://localhost/r/${RID}/menu`, {
        headers: { 'next-router-segment-prefetch': '/_tree' },
      }),
      new NextRequest(`http://localhost/r/${RID}/menu`, {
        headers: { cookie: `radd_console_restaurant=${RID}` },
      }),
    ]) {
      expect(setCookie(proxy(request)), request.url).toBe('');
    }
  });
});
