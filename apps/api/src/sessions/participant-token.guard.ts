import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { type FastifyRequest } from 'fastify';

import { DomainError, isUuid } from '@radd/shared';

import { API_ENV, type ApiEnv } from '../config/env.module';
import { readDinerDevice } from '../public/diner-device-cookie';
import { type ParticipantClaims, readParticipantTokens } from './participant-token';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by `ParticipantTokenGuard` on `/public/sessions/{sid}/…` routes. */
    participantClaims?: ParticipantClaims;
  }
}

/** The session in a diner session route's path, when there is one. */
const SESSION_PATH = /^\/v1\/public\/sessions\/([0-9a-fA-F-]{36})(?:\/|$|\?)/;

export function sessionIdFromUrl(url: string): string | undefined {
  const id = SESSION_PATH.exec(url)?.[1];
  return id && isUuid(id) ? id.toLowerCase() : undefined;
}

/**
 * The participant behind a request to `/public/sessions/{sid}/…`, before any tenant is chosen: a
 * genuine `rm_pt` token for that session, given to the device whose genuine `rm_dev` cookie came
 * with it. Undefined otherwise.
 */
export function participantOf(
  request: Pick<FastifyRequest, 'headers' | 'url'>,
  sessionId: string,
  env: Pick<ApiEnv, 'PARTICIPANT_TOKEN_SECRET' | 'DEVICE_COOKIE_SECRET'>,
): {
  claims?: ParticipantClaims;
  refusal?: 'PARTICIPANT_TOKEN_REQUIRED' | 'PARTICIPANT_NOT_ACTIVE';
} {
  const tokens = readParticipantTokens(request.headers.cookie, env.PARTICIPANT_TOKEN_SECRET);
  if (tokens.length === 0) return { refusal: 'PARTICIPANT_TOKEN_REQUIRED' };
  const device = readDinerDevice(request.headers.cookie, env.DEVICE_COOKIE_SECRET);
  // A token copied to another phone is worthless: its device must come with it.
  const mine = tokens.filter(({ claims }) => claims.dev === device);
  if (mine.length === 0) return { refusal: 'PARTICIPANT_TOKEN_REQUIRED' };
  const forSession = mine.find(({ claims }) => claims.sid === sessionId);
  // A phone that holds a token for another table is not a participant of this one.
  if (!forSession) return { refusal: 'PARTICIPANT_NOT_ACTIVE' };
  return { claims: forSession.claims };
}

/**
 * Lets a request through only with a participant token for the route's session (API §2,
 * ADR-059): `401 PARTICIPANT_TOKEN_REQUIRED` without a genuine token of this device,
 * `403 PARTICIPANT_NOT_ACTIVE` with one for another session. Whether the person is still at the
 * table, and the session still open, is checked in the session's transaction.
 */
@Injectable()
export class ParticipantTokenGuard implements CanActivate {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const params = request.params as { sid?: unknown };
    const sessionId = typeof params.sid === 'string' && isUuid(params.sid) ? params.sid : undefined;
    // A malformed ID reaches the validation pipe, which answers 400.
    if (!sessionId) return true;
    const { claims, refusal } = participantOf(request, sessionId.toLowerCase(), this.env);
    if (!claims) throw new DomainError(refusal ?? 'PARTICIPANT_TOKEN_REQUIRED');
    request.participantClaims = claims;
    return true;
  }
}

/** The claims `ParticipantTokenGuard` accepted. */
export const CurrentParticipant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ParticipantClaims => {
    const claims = context.switchToHttp().getRequest<FastifyRequest>().participantClaims;
    if (!claims) throw new DomainError('PARTICIPANT_TOKEN_REQUIRED');
    return claims;
  },
);
