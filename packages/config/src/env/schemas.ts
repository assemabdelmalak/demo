import { z } from 'zod';

import {
  appEnv,
  bool,
  csv,
  optionalString,
  optionalUrl,
  port,
  positiveInt,
  refineAiProvider,
  refineSecrets,
  requiredString,
  sampleRate,
  url,
} from './helpers.js';

// Variable names and defaults mirror `.env.example`. Anything `.env.example` leaves empty is optional.

const common = {
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_ENV: appEnv.default('local'),
  APP_DOMAIN: z.string().min(1).default('localhost'),
  GIT_SHA: z.string().min(1).default('dev'),
  APP_VERSION: z.string().min(1).default('0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SENTRY_TRACES_SAMPLE_RATE: sampleRate.default(0),
};

const publicUrls = {
  DINER_PUBLIC_URL: url,
  CONSOLE_PUBLIC_URL: url,
  API_PUBLIC_URL: url,
  CDN_PUBLIC_URL: url,
};

/**
 * Header the edge proxy sets to the real client IP (`cf-connecting-ip` behind Cloudflare).
 * Unset: use the socket address. Forwarding headers are never trusted otherwise (ADR-016). The
 * console passes this one header on when it relays a shared tablet's calls (ADR-026, P2-T11.c),
 * and the diner's server on its calls to the public routes (ADR-049).
 */
const clientIpHeader = z.preprocess(
  (value) => (value === '' ? undefined : typeof value === 'string' ? value.toLowerCase() : value),
  z
    .string()
    .regex(/^[a-z0-9-]+$/, 'must be an HTTP header name')
    .optional(),
);

const database = {
  DATABASE_URL: url,
  DATABASE_POOL_MAX: positiveInt.default(20),
};

const valkey = {
  REDIS_URL: url,
};

const storage = {
  S3_ENDPOINT: url,
  S3_REGION: z.string().min(1).default('auto'),
  S3_ACCESS_KEY_ID: requiredString,
  S3_SECRET_ACCESS_KEY: requiredString,
  S3_BUCKET_PUBLIC: requiredString,
  S3_BUCKET_PRIVATE: requiredString,
  S3_FORCE_PATH_STYLE: bool.default(false),
};

const ai = {
  AI_ENABLED: bool.default(true),
  /** `mock` answers in the model's place, for local work and browser tests (ADR-075). */
  AI_PROVIDER: z.enum(['anthropic', 'mock']).default('anthropic'),
  ANTHROPIC_API_KEY: optionalString,
  AI_MODEL_CHAT: requiredString,
  AI_MODEL_CLASSIFY: requiredString,
  AI_MODEL_IMPORT: requiredString,
  AI_MODEL_IMPORT_FALLBACK: requiredString,
  AI_MODEL_TRANSLATE: requiredString,
  AI_MODEL_ALLERGEN_SUGGEST: requiredString,
  AI_MODEL_INSIGHTS_CLASSIFY: requiredString,
  AI_MODEL_INSIGHTS_SUMMARY: requiredString,
  AI_CHAT_EFFORT: z.enum(['low', 'medium', 'high']).default('low'),
  AI_CACHE_TTL: z.enum(['5m', '1h']).default('5m'),
  /** For every organisation together, each calendar month (UTC). The owner's limit, 2026-12-28. */
  AI_MONTHLY_BUDGET_USD: positiveInt.default(20),
  /** The most of it that one organisation may use. The owner's limit, 2026-12-29. */
  AI_MONTHLY_BUDGET_PER_ORG_USD: positiveInt.default(5),
  LANGFUSE_PUBLIC_KEY: optionalString,
  LANGFUSE_SECRET_KEY: optionalString,
  LANGFUSE_HOST: optionalUrl,
};

const aiEffort = z.enum(['low', 'medium', 'high']);

/** The worker's AI jobs (ADR-075, `aiRoute` in `@radd/ai`); the API only queues them. */
const aiJobs = {
  /**
   * Reads the names and prices of a menu page a second time. It has a default, unlike the older
   * model names, so that a worker with a `.env` from before Phase 6 still starts.
   */
  AI_MODEL_IMPORT_CHECK: requiredString.default('claude-haiku-5-5'),
  AI_EFFORT_IMPORT: aiEffort.default('medium'),
  AI_EFFORT_IMPORT_CHECK: aiEffort.default('low'),
  AI_EFFORT_TRANSLATE: aiEffort.default('low'),
  AI_EFFORT_ALLERGEN_SUGGEST: aiEffort.default('medium'),
  AI_JOB_MAX_OUTPUT_TOKENS: positiveInt.default(16_000),
  /** For one attempt of one job. */
  AI_JOB_TIMEOUT_MS: positiveInt.default(120_000),
};

const mail = {
  MAIL_PROVIDER: z.enum(['smtp', 'resend']).default('smtp'),
  SMTP_URL: optionalUrl,
  RESEND_API_KEY: optionalString,
  EMAIL_FROM: requiredString,
};

const whatsapp = {
  WHATSAPP_ENABLED: bool.default(false),
  WHATSAPP_PHONE_NUMBER_ID: optionalString,
  WHATSAPP_BUSINESS_ACCOUNT_ID: optionalString,
  WHATSAPP_ACCESS_TOKEN: optionalString,
  WHATSAPP_APP_SECRET: optionalString,
  WHATSAPP_VERIFY_TOKEN: optionalString,
  WHATSAPP_GRAPH_VERSION: z.string().min(1).default('v23.0'),
};

const API_SECRET_KEYS = [
  'BETTER_AUTH_SECRET',
  'PARTICIPANT_TOKEN_SECRET',
  'DEVICE_COOKIE_SECRET',
  'RECEIPT_TOKEN_SECRET',
  'DINER_REVALIDATE_SECRET',
  'ACTOR_HASH_SECRET',
  'TRACE_SAMPLING_SECRET',
] as const;

/**
 * Shared by the API and both Next servers: keys the hash of a request ID that decides whether the
 * request is traced, so every service that sees the ID agrees and a client cannot predict it
 * (ADR-019).
 */
const tracing = {
  TRACE_SAMPLING_SECRET: requiredString,
};

export const apiEnvSchema = z
  .object({
    ...common,
    ...publicUrls,
    ...database,
    DATABASE_URL_ADMIN: url,
    ...valkey,
    ...storage,
    ...ai,
    ...mail,
    ...whatsapp,
    API_PORT: port.default(4000),
    CLIENT_IP_HEADER: clientIpHeader,
    /**
     * New diner device cookies one address may be given a minute (security review of Phase 3,
     * M1). Leave it at 30 outside the browser tests, which open many fresh phones from one
     * address.
     */
    DINER_NEW_DEVICES_PER_MINUTE: positiveInt.default(30),
    /** Keys the HMAC that turns IPs and IDs into Valkey key fragments. */
    ACTOR_HASH_SECRET: requiredString,
    BETTER_AUTH_SECRET: requiredString,
    BETTER_AUTH_URL: url,
    AUTH_COOKIE_DOMAIN: requiredString,
    PARTICIPANT_TOKEN_SECRET: requiredString,
    DEVICE_COOKIE_SECRET: requiredString,
    RECEIPT_TOKEN_SECRET: requiredString,
    DINER_REVALIDATE_SECRET: requiredString,
    SUPER_ADMIN_EMAILS: csv(z.email()),
    SENTRY_DSN_API: optionalUrl,
    ...tracing,
    CLOUDFLARE_API_TOKEN: optionalString,
    CLOUDFLARE_ZONE_ID: optionalString,
  })
  .superRefine(refineSecrets(API_SECRET_KEYS))
  .superRefine(refineAiProvider);

export const workerEnvSchema = z
  .object({
    ...common,
    ...publicUrls,
    /**
     * The worker connects as `app_worker` (ADR-021), the only role that may claim outbox events
     * across organisations (ADR-028). Its own variable, not `DATABASE_URL`: locally one `.env`
     * serves every app, and the worker must never hold the API's credential, nor the API its.
     */
    DATABASE_URL_WORKER: url,
    DATABASE_POOL_MAX: database.DATABASE_POOL_MAX,
    ...valkey,
    ...storage,
    ...ai,
    ...aiJobs,
    ...mail,
    ...whatsapp,
    WORKER_HEALTH_PORT: port.default(4100),
    SENTRY_DSN_WORKER: optionalUrl,
  })
  .superRefine(refineAiProvider);

/**
 * Browser-safe values. Read on the server at request time and handed to the client,
 * so one Docker image serves every environment (ADR-012). Nothing else may reach the browser.
 */
export const dinerPublicEnvSchema = z.object({
  APP_ENV: common.APP_ENV,
  GIT_SHA: common.GIT_SHA,
  NEXT_PUBLIC_API_URL: url,
  NEXT_PUBLIC_CDN_URL: url,
  NEXT_PUBLIC_SENTRY_DSN_DINER: optionalUrl,
});

export const consolePublicEnvSchema = z.object({
  APP_ENV: common.APP_ENV,
  GIT_SHA: common.GIT_SHA,
  NEXT_PUBLIC_API_URL: url,
  NEXT_PUBLIC_CDN_URL: url,
  NEXT_PUBLIC_SENTRY_DSN_CONSOLE: optionalUrl,
});

export const dinerEnvSchema = z
  .object({
    ...common,
    ...publicUrls,
    ...dinerPublicEnvSchema.shape,
    DINER_REVALIDATE_SECRET: requiredString,
    CLIENT_IP_HEADER: clientIpHeader,
    ...tracing,
  })
  .superRefine(refineSecrets(['DINER_REVALIDATE_SECRET', 'TRACE_SAMPLING_SECRET']));

export const consoleEnvSchema = z
  .object({
    ...common,
    ...publicUrls,
    ...consolePublicEnvSchema.shape,
    CLIENT_IP_HEADER: clientIpHeader,
    ...tracing,
  })
  .superRefine(refineSecrets(['TRACE_SAMPLING_SECRET']));

/**
 * The one-off migration process (`node dist/migrate.js`). It alone holds the schema owner's
 * credential; the API and worker connect with roles that cannot change the schema.
 */
export const migrateEnvSchema = z.object({
  DATABASE_URL_MIGRATOR: url,
});

/**
 * `pnpm db:seed` (the demo restaurant, SEED_DATA). It writes tenant rows as the API's role, the
 * subscription as the admin role, and needs the API's `BETTER_AUTH_SECRET`: PIN hashes and the
 * super admin's TOTP secret only verify under the secret the API runs with.
 */
export const seedEnvSchema = z
  .object({
    APP_ENV: common.APP_ENV,
    DATABASE_URL: url,
    DATABASE_URL_ADMIN: url,
    BETTER_AUTH_SECRET: requiredString,
    SUPER_ADMIN_EMAILS: csv(z.email()),
    // Storage is optional: without it the seed leaves out the dish photos (P2-T02.c).
    S3_ENDPOINT: optionalUrl,
    S3_REGION: storage.S3_REGION,
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    S3_BUCKET_PUBLIC: optionalString,
    S3_BUCKET_PRIVATE: optionalString,
    S3_FORCE_PATH_STYLE: storage.S3_FORCE_PATH_STYLE,
  })
  .superRefine(refineSecrets(['BETTER_AUTH_SECRET']));

export const envSchemas = {
  api: apiEnvSchema,
  worker: workerEnvSchema,
  diner: dinerEnvSchema,
  console: consoleEnvSchema,
  migrate: migrateEnvSchema,
  seed: seedEnvSchema,
} as const;

export const publicEnvSchemas = {
  diner: dinerPublicEnvSchema,
  console: consolePublicEnvSchema,
} as const;

export type AppName = keyof typeof envSchemas;
export type WebAppName = keyof typeof publicEnvSchemas;
export type Env<A extends AppName> = z.infer<(typeof envSchemas)[A]>;
export type PublicEnv<A extends WebAppName> = z.infer<(typeof publicEnvSchemas)[A]>;
