import helmet from '@fastify/helmet';
import { Logger as NestLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { SwaggerModule } from '@nestjs/swagger';
import { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify';
import { Logger } from 'nestjs-pino';

import { QUEUE_NAMES } from '@radd/shared';

import { registerBullBoard } from './admin/bull-board';
import { registerBeaconBodies } from './analytics/beacon-body';
import { type AppModuleOptions, AppModule } from './app.module';
import { AuditService } from './audit/audit.service';
import { SignInLockout } from './auth/address-limits';
import { type AuthRateLimitStorage } from './auth/auth-rate-limit';
import { type Auth } from './auth/auth.config';
import { registerAuth } from './auth/auth.fastify';
import { AUTH, AUTH_OPTIONS, AUTH_RATE_LIMITER, type AuthModuleOptions } from './auth/auth.module';
import { authUrlParts, LOCALE_HEADER } from './auth/auth.utils';
import { PinSessionGate } from './auth/pin-session';
import { resolveClientIp } from './common/actor';
import { registerNullCharacterRefusal } from './common/null-characters';
import {
  allowedOriginsFor,
  originPolicyFrom,
  policyPath,
  registerOriginPolicy,
} from './common/origin-policy';
import { problemTypeBase, toProblem } from './common/problem';
import { sendProblem } from './common/problem.filter';
import { genRequestId, REQUEST_ID_HEADER } from './common/request-id';
import { type ApiEnv } from './config/env.module';
import { IDEMPOTENCY_HEADER, IDEMPOTENT_REPLAYED_HEADER } from './idempotency/idempotent.decorator';
import { buildOpenApiDocument, DOCS_PATH } from './openapi/document';
import { PUBLIC_ROUTES_PREFIX, readDinerDevice } from './public/diner-device-cookie';
import { QueueProducer } from './queues/queue-producer';
import { participantOf, sessionIdFromUrl } from './sessions/participant-token.guard';

export const API_PREFIX = 'v1';

/** `@fastify/cors` options as Nest passes them through (the package is not a direct dependency). */
type CorsOptions = NonNullable<Parameters<NestFastifyApplication['enableCors']>[0]>;
type CorsDelegatorCallback = (error: Error | null, options?: CorsOptions) => void;

/**
 * Builds the configured Nest/Fastify app without listening. Used by `main.ts` and the integration
 * tests (via `app.inject`), so both see the same global behaviour.
 */
export async function createApp(
  env: ApiEnv,
  options: AppModuleOptions = {},
): Promise<NestFastifyApplication> {
  const typeBase = problemTypeBase(env.APP_DOMAIN);
  const adapter = new FastifyAdapter({
    genReqId: genRequestId,
    // Router-level failures (bad percent-encoding, overlong params) happen before Nest sees the
    // request; answer them in the same problem+json shape with the request ID.
    frameworkErrors: (error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
      sendProblem(reply, request, toProblem(error, typeBase), typeBase);
    },
    requestIdHeader: false,
    // X-Forwarded-For is client-controlled; the client IP comes from CLIENT_IP_HEADER (ADR-016).
    trustProxy: false,
    bodyLimit: 1024 * 1024,
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(env, options),
    adapter,
    {
      bufferLogs: true,
    },
  );
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();

  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    request.clientIp = resolveClientIp(request, env.CLIENT_IP_HEADER);
    done();
  });

  // Before the auth bridge and Bull Board: cookie-carrying writes must come from an allowed
  // origin for their path (ADR-045). CORS below follows the same rule.
  const origins = originPolicyFrom({
    CONSOLE_PUBLIC_URL: env.CONSOLE_PUBLIC_URL,
    DINER_PUBLIC_URL: env.DINER_PUBLIC_URL,
    API_ORIGIN: env.BETTER_AUTH_URL,
  });
  registerOriginPolicy(fastify, origins, typeBase);

  // After the client-IP hook: the auth bridge forwards `request.clientIp`, and its session hook
  // must set `request.principal` before the global throttler guard reads it (ADR-016).
  const authOptions = app.get<Required<AuthModuleOptions>>(AUTH_OPTIONS);
  await registerAuth(fastify, app.get<Auth>(AUTH), env, {
    limiter: app.get<AuthRateLimitStorage>(AUTH_RATE_LIMITER),
    codeRequestLimit: authOptions.codeRequestLimit,
    signInLockout: authOptions.signInLockout ? app.get(SignInLockout) : undefined,
    logger: new NestLogger('AuthBridge'),
    pinSessions: app.get(PinSessionGate),
  });

  // After the auth bridge, so a signed-in user still counts as themselves: on the diner's routes a
  // genuine `rm_dev` cookie makes the caller its device for the rate limiter, not its address,
  // because a whole dining room shares one Wi-Fi address (CLAUDE §3.7, ADR-049).
  fastify.addHook('onRequest', (request, _reply, done) => {
    if (
      request.url.startsWith(PUBLIC_ROUTES_PREFIX) &&
      !request.principal?.userId &&
      !request.principal?.deviceId
    ) {
      const deviceId = readDinerDevice(request.headers.cookie, env.DEVICE_COOKIE_SECRET);
      if (deviceId) request.principal = { ...request.principal, deviceId };
      // On a session's routes, the participant of that session (ADR-059): its own bucket.
      const sessionId = sessionIdFromUrl(request.url);
      const claims = sessionId ? participantOf(request, sessionId, env).claims : undefined;
      if (claims) request.principal = { ...request.principal, participantId: claims.pid };
    }
    done();
  });

  // The analytics beacon may send its JSON as `text/plain` (ADR-056).
  registerBeaconBodies(fastify);

  // After the beacon's body is parsed: PostgreSQL cannot store U+0000, so a string holding it
  // is refused here rather than failing at the database (security review of Phase 4, L1).
  registerNullCharacterRefusal(fastify, typeBase);

  // After the auth bridge: its root hook resolves the session this plugin's guard reads (ADR-027).
  const queues = app.get(QueueProducer);
  const bullBoardLogger = new NestLogger('BullBoard');
  await registerBullBoard(fastify, {
    queues: QUEUE_NAMES.map((name) => queues.queue(name)),
    allowlist: env.SUPER_ADMIN_EMAILS,
    apiOrigin: authUrlParts(env.BETTER_AUTH_URL).origin,
    typeBase,
    audit: app.get(AuditService),
    onAuditError: (error) => {
      bullBoardLogger.error({ err: error }, 'Bull Board change not audited');
    },
  });

  // Credentialed CORS by path (ADR-045): the diner origin may read `/v1/public/*` only, so a
  // script on the diner site cannot read console data (the team list, the allergen matrix) with
  // an owner's cookie. Bull Board is same-origin and gets no CORS at all.
  const cors = {
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'content-type',
      'authorization',
      REQUEST_ID_HEADER,
      IDEMPOTENCY_HEADER,
      LOCALE_HEADER,
    ],
    exposedHeaders: [REQUEST_ID_HEADER, IDEMPOTENT_REPLAYED_HEADER, 'retry-after'],
    maxAge: 600,
  };
  app.enableCors({
    delegator: (request: FastifyRequest, callback: CorsDelegatorCallback) => {
      const allowed = allowedOriginsFor(policyPath(request), origins).filter(
        (origin) => origin !== origins.api,
      );
      callback(null, { ...cors, origin: [...allowed] });
    },
  });

  // Full CSP with nonces is P10-T01 (ADR-017). Outside production the API serves Swagger UI,
  // which needs inline scripts, so CSP is relaxed there; the JSON API itself is unaffected.
  await app.register(helmet, {
    contentSecurityPolicy: env.APP_ENV === 'production' ? undefined : false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  });

  // Interactive docs outside production only (P0-T04); `pnpm openapi` exports the same document.
  if (env.APP_ENV !== 'production') {
    SwaggerModule.setup(DOCS_PATH, app, () => buildOpenApiDocument(app), {
      jsonDocumentUrl: `${DOCS_PATH}/openapi.json`,
    });
  }

  return app;
}
