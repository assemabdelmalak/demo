import { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

import { DomainError } from '@radd/shared';

import { toProblem } from './problem';
import { sendProblem } from './problem.filter';
import { BULL_BOARD_PATH } from '../admin/bull-board';

/**
 * Which browser origins may use the API with cookies (ADR-045, security review item L3).
 *
 * The session cookie lives on the parent domain, so the diner site (`m.`) and the CDN share its
 * site with the console: SameSite=Lax alone would let a script there act as a signed-in owner.
 * The rule is by path: diners only ever call `/v1/public/*`; everything else is the console's.
 */
export interface OriginPolicy {
  /** `CONSOLE_PUBLIC_URL`'s origin: the only origin for console and account routes. */
  console: string;
  /** `DINER_PUBLIC_URL`'s origin: allowed on `/v1/public/*` only. */
  diner: string;
  /** The API's own origin: Bull Board's UI calls its API from there (ADR-027). */
  api: string;
}

export function originPolicyFrom(urls: {
  CONSOLE_PUBLIC_URL: string;
  DINER_PUBLIC_URL: string;
  API_ORIGIN: string;
}): OriginPolicy {
  return {
    console: new URL(urls.CONSOLE_PUBLIC_URL).origin,
    diner: new URL(urls.DINER_PUBLIC_URL).origin,
    api: new URL(urls.API_ORIGIN).origin,
  };
}

export const PUBLIC_PATH_PREFIX = '/v1/public/';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

function isUnder(path: string, prefix: string): boolean {
  const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  return path === base || path.startsWith(`${base}/`);
}

/** The origins that may call `path` with credentials (pure). */
export function allowedOriginsFor(path: string, policy: OriginPolicy): readonly string[] {
  if (isUnder(path, PUBLIC_PATH_PREFIX)) return [policy.diner, policy.console];
  if (isUnder(path, BULL_BOARD_PATH)) return [policy.api];
  return [policy.console];
}

type RequestLike = Pick<FastifyRequest, 'method' | 'url' | 'headers'> & {
  routeOptions?: { url?: string | undefined };
};

/**
 * The path the rule is applied to. Fastify routes a request before its hooks run, so for a matched
 * route this is the route's template (`/v1/restaurants/:rid`): percent-encoding or other spellings
 * of the URL cannot make a console route look public. Preflights (the `OPTIONS *` route) and
 * unmatched paths fall back to the URL's own path.
 */
export function policyPath(request: RequestLike): string {
  const template = request.routeOptions?.url;
  if (template && template !== '*') return template;
  try {
    return new URL(request.url, 'http://api.invalid').pathname;
  } catch {
    return request.url;
  }
}

function hasCookie(headers: FastifyRequest['headers']): boolean {
  const cookie = headers.cookie;
  return typeof cookie === 'string' && cookie.trim() !== '';
}

/**
 * Why a request is refused, or null (pure). Only writes that carry a cookie are checked: they are
 * the ones a page on another origin could make in the visitor's name. A missing or `null` Origin
 * is refused, since every browser sends one on such a request; server-side callers set their own
 * (the console's `serverApiClient`).
 */
export function originRefusal(request: RequestLike, policy: OriginPolicy): DomainError | null {
  if (SAFE_METHODS.has(request.method) || !hasCookie(request.headers)) return null;
  const origin = request.headers.origin;
  if (typeof origin !== 'string' || origin === '' || origin === 'null') {
    return new DomainError('FORBIDDEN', { detail: 'Origin header required' });
  }
  if (!allowedOriginsFor(policyPath(request), policy).includes(origin)) {
    return new DomainError('FORBIDDEN', { detail: 'Cross-origin request refused' });
  }
  return null;
}

/**
 * Installs the Origin rule as a root `onRequest` hook, so it runs before the auth bridge, Bull
 * Board and every Nest route. Better Auth keeps its own Origin check as a second layer.
 */
export function registerOriginPolicy(
  fastify: FastifyInstance,
  policy: OriginPolicy,
  typeBase: string,
): void {
  fastify.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const refusal = originRefusal(request, policy);
    if (!refusal) return;
    sendProblem(reply, request, toProblem(refusal, typeBase), typeBase);
    return reply;
  });
}
