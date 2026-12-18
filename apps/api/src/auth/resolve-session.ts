import { type IncomingHttpHeaders } from 'node:http';

import { fromNodeHeaders } from 'better-auth/node';

import { type AuthSession } from './auth-session';
import { type Auth } from './auth.config';
import { hasCookie } from './auth.fastify';
import { type PinSessionGate } from './pin-session';

/** The name of Better Auth's session cookie, read once at start-up. */
export async function sessionCookieName(auth: Auth): Promise<string> {
  return (await auth.$context).authCookies.sessionToken.name;
}

/**
 * The signed-in member behind a request's cookies, or undefined when there is none: the API's
 * `onRequest` hook for HTTP routes, and the `/staff` socket's handshake (P4-T03.a). Throws when the
 * session cannot be read (the database is down); callers treat that as signed out.
 *
 * A PIN session (ADR-026) counts only with its own device's cookie, within 12 hours, and always in
 * the device's organisation, whatever the session row says.
 */
export async function resolveAuthSession(
  auth: Auth,
  pinSessions: PinSessionGate,
  headers: IncomingHttpHeaders,
  sessionCookie: string,
): Promise<AuthSession | undefined> {
  if (!hasCookie(headers.cookie, sessionCookie)) return undefined;
  // `disableRefresh`: reading the session must not extend it on every API call; Better Auth's own
  // `/get-session`, which the console calls, does the sliding refresh.
  const result = await auth.api.getSession({
    headers: fromNodeHeaders(headers),
    query: { disableRefresh: true },
  });
  if (!result) return undefined;
  const { session, user } = result;
  let activeOrganizationId = session.activeOrganizationId ?? null;
  if (session.pinSession) {
    const verdict = await pinSessions.check(
      {
        sessionId: session.id,
        staffDeviceId: session.staffDeviceId ?? null,
        createdAt: session.createdAt,
      },
      headers.cookie,
    );
    if (!verdict.ok) return undefined;
    activeOrganizationId = verdict.organizationId;
  }
  return {
    sessionId: session.id,
    userId: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    activeOrganizationId,
    pinSession: session.pinSession ?? false,
    staffDeviceId: session.staffDeviceId ?? null,
    twoFactorVerifiedAt: session.twoFactorVerifiedAt ?? null,
    twoFactorEnabled: user.twoFactorEnabled ?? false,
    createdAt: session.createdAt,
  };
}
