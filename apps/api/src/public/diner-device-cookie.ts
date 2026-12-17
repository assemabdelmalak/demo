import { createHmac, timingSafeEqual } from 'node:crypto';

import { isUuid } from '@radd/shared';

import { crossSubDomainCookieDomain } from '../auth/auth.utils';

/** The diner's anonymous device cookie (API §2). */
export const DINER_DEVICE_COOKIE = 'rm_dev';

/** A year (API §2): a phone that comes back next month is the same device. */
export const DINER_DEVICE_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Domain separation, so this key's MACs mean nothing anywhere else. */
const MAC_CONTEXT = 'rm_dev.v1.';

/** `<uuid>.<43 base64url characters>`. */
const VALUE_PATTERN = /^([0-9a-fA-F-]{36})\.([A-Za-z0-9_-]{43})$/;

export interface DinerDeviceCookieSpec {
  /** The parent domain (`AUTH_COOKIE_DOMAIN`), so the diner's own server also receives it; none locally. */
  domain: string | undefined;
  secure: boolean;
}

/**
 * Where the browser keeps the cookie (ADR-049): on the parent domain, like the session cookie, so
 * the API and the diner's server both receive it; host-only on `localhost`. Secure whenever the
 * API is served over HTTPS. Not a `__Host-` cookie: that prefix forbids a domain. A sibling
 * subdomain could still set an `rm_dev` of its own, but it cannot forge one: only a value signed
 * with `DEVICE_COOKIE_SECRET` is ever read.
 */
export function dinerDeviceCookieSpec(env: {
  AUTH_COOKIE_DOMAIN: string;
  API_PUBLIC_URL: string;
}): DinerDeviceCookieSpec {
  return {
    domain: crossSubDomainCookieDomain(env.AUTH_COOKIE_DOMAIN),
    secure: new URL(env.API_PUBLIC_URL).protocol === 'https:',
  };
}

function mac(deviceId: string, secret: string): Buffer {
  return createHmac('sha256', secret)
    .update(MAC_CONTEXT + deviceId.toLowerCase())
    .digest();
}

/** The cookie's value: the device ID and its HMAC-SHA256 under `DEVICE_COOKIE_SECRET`. */
export function signDinerDevice(deviceId: string, secret: string): string {
  return `${deviceId.toLowerCase()}.${mac(deviceId, secret).toString('base64url')}`;
}

/** The device ID in a cookie value, when it is well formed and signed with `secret`. */
export function verifyDinerDevice(value: string, secret: string): string | undefined {
  const match = VALUE_PATTERN.exec(value);
  const id = match?.[1];
  const signature = match?.[2];
  if (!id || !signature || !isUuid(id)) return undefined;
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(id, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  return id.toLowerCase();
}

/**
 * The device ID from a `Cookie` header. Several `rm_dev` cookies can arrive (one per domain the
 * browser holds); the first one that verifies wins, and anything unsigned counts as none.
 */
export function readDinerDevice(
  cookieHeader: string | undefined,
  secret: string,
): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${DINER_DEVICE_COOKIE}=`)) continue;
    const id = verifyDinerDevice(trimmed.slice(DINER_DEVICE_COOKIE.length + 1), secret);
    if (id) return id;
  }
  return undefined;
}

/** `Set-Cookie` value that stores the signed device ID for a year. */
export function serializeDinerDeviceCookie(spec: DinerDeviceCookieSpec, value: string): string {
  const parts = [
    `${DINER_DEVICE_COOKIE}=${value}`,
    'Path=/',
    `Max-Age=${String(DINER_DEVICE_COOKIE_MAX_AGE_SECONDS)}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (spec.domain) parts.push(`Domain=${spec.domain}`);
  if (spec.secure) parts.push('Secure');
  return parts.join('; ');
}

/** The diner's routes, where a device cookie identifies the caller to the rate limiter. */
export const PUBLIC_ROUTES_PREFIX = '/v1/public/';
