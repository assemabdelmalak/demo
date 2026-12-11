import { createHash, randomBytes } from 'node:crypto';

/** A year: a shared tablet stays registered until a manager revokes it. */
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** 32 random bytes, base64url without padding. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface DeviceCookieSpec {
  name: string;
  path: string;
  secure: boolean;
}

/**
 * The staff device cookie (ADR-026, amended in P2-T11.c). Host-only (no `Domain`). The tablet
 * reaches the device routes through the console's own address, which relays them here, so the
 * browser keeps the cookie on the console's host: every console page request carries it, and the
 * console's server passes it on when it renders the tablet's pages. The diner site, the CDN and
 * staging never receive it.
 *
 * Over HTTPS it is `__Host-radd_device` with `Path=/`: browsers accept a `__Host-` cookie only
 * when it is Secure, host-only and on `/`, and the prefix stops a sibling subdomain or a
 * plain-HTTP response from planting or overwriting it. Over plain HTTP (local development) the
 * prefix is impossible, so it is `radd_device`, also on `/` so that pages receive it. Plain-HTTP
 * cookies ignore the port, so locally every app on `localhost` receives it.
 *
 * Whether it is Secure follows the console's address, where the browser keeps it.
 */
export function deviceCookieSpec(consoleUrl: string): DeviceCookieSpec {
  const secure = new URL(consoleUrl).protocol === 'https:';
  return secure
    ? { name: '__Host-radd_device', path: '/', secure }
    : { name: 'radd_device', path: '/', secure };
}

/** `Set-Cookie` value that stores the device token. */
export function serializeDeviceCookie(spec: DeviceCookieSpec, token: string): string {
  const parts = [
    `${spec.name}=${token}`,
    `Path=${spec.path}`,
    `Max-Age=${String(DEVICE_COOKIE_MAX_AGE_SECONDS)}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (spec.secure) parts.push('Secure');
  return parts.join('; ');
}

/** A fresh device token: 32 random bytes. Shown to the browser once, in the cookie only. */
export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

/** What the database stores: SHA-256 of the token, hex. The token itself is never stored. */
export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * The device token from a `Cookie` header, if it carries a well-formed one. Anything else is
 * treated as no cookie at all.
 */
export function readDeviceToken(
  cookieHeader: string | undefined,
  name: string,
): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    const value = trimmed.slice(name.length + 1);
    return TOKEN_PATTERN.test(value) ? value : undefined;
  }
  return undefined;
}
