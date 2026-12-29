import { readFileSync } from 'node:fs';
import { parseEnv as parseDotenv } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type AppName,
  EnvValidationError,
  envSchemas,
  loadEnv,
  loadEnvOrExit,
  loadPublicEnv,
  parseEnv,
  publicEnvSchemas,
} from './index.js';

const example = parseDotenv(
  readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8'),
);
const apps = Object.keys(envSchemas) as AppName[];
const REAL_SECRET = 'x'.repeat(48);

function issuesFor(app: AppName, source: Record<string, string | undefined>) {
  const result = parseEnv(app, source);
  if (result.ok) throw new Error(`expected ${app} env to be invalid`);
  return result.issues;
}

function schemaKeys(app: AppName): string[] {
  // superRefine wraps the object for some apps; both expose the original shape via `.shape` or `._zod.def`.
  const schema = envSchemas[app] as unknown as { shape?: Record<string, unknown> };
  if (schema.shape) return Object.keys(schema.shape);
  const inner = (envSchemas[app] as unknown as { _zod: { def: { in?: { shape: object } } } })._zod
    .def;
  return Object.keys(inner.in?.shape ?? {});
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('.env.example', () => {
  it.each(apps)('is a valid local environment for %s', (app) => {
    expect(parseEnv(app, example)).toMatchObject({ ok: true });
  });

  it('declares every variable an app schema reads (no drift)', () => {
    const declared = new Set(Object.keys(example));
    const missing = apps.flatMap((app) =>
      schemaKeys(app)
        .filter((key) => !declared.has(key))
        .map((key) => `${app}:${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('has no variable that no app reads (no drift)', () => {
    const read = new Set(apps.flatMap(schemaKeys));
    // Read by tooling that lands later (AI evals in P7), not by the apps.
    const infraOnly = new Set(['EVAL_BUDGET_USD']);
    const unread = Object.keys(example).filter((key) => !read.has(key) && !infraOnly.has(key));
    expect(unread).toEqual([]);
  });
});

describe('database credentials', () => {
  it("gives the worker its own role's URL and never the API's", () => {
    expect(schemaKeys('worker')).toContain('DATABASE_URL_WORKER');
    expect(schemaKeys('worker')).not.toContain('DATABASE_URL');
    expect(schemaKeys('worker')).not.toContain('DATABASE_URL_ADMIN');
    expect(schemaKeys('api')).not.toContain('DATABASE_URL_WORKER');
    expect(new URL(example.DATABASE_URL_WORKER ?? '').username).toBe('app_worker');
  });

  it('gives the seed the API role for tenant rows and the admin role for the plan only', () => {
    expect(
      schemaKeys('seed')
        .filter((key) => key.startsWith('DATABASE_URL'))
        .sort(),
    ).toEqual(['DATABASE_URL', 'DATABASE_URL_ADMIN']);
  });

  it('lets the seed run without storage, leaving the photos out', () => {
    const { S3_ENDPOINT: _endpoint, S3_ACCESS_KEY_ID: _key, ...rest } = example;
    const without = parseEnv('seed', rest);
    expect(without.ok && [without.env.S3_ENDPOINT, without.env.S3_ACCESS_KEY_ID]).toEqual([
      undefined,
      undefined,
    ]);
    const full = parseEnv('seed', example);
    expect(full.ok && full.env.S3_BUCKET_PUBLIC).toBe(example.S3_BUCKET_PUBLIC);
  });
});

describe('parseEnv', () => {
  it('lists every missing required variable, not just the first', () => {
    const { DATABASE_URL: _db, REDIS_URL: _redis, ...rest } = example;
    const issues = issuesFor('api', rest);
    expect(issues).toEqual(
      expect.arrayContaining([
        { key: 'DATABASE_URL', message: 'is required' },
        { key: 'REDIS_URL', message: 'is required' },
      ]),
    );
  });

  it('treats an empty value as missing', () => {
    expect(issuesFor('worker', { ...example, REDIS_URL: '' })).toEqual([
      { key: 'REDIS_URL', message: 'is required' },
    ]);
  });

  it('applies the default when a variable with one is empty', () => {
    const result = parseEnv('worker', {
      ...example,
      DATABASE_POOL_MAX: '',
      WORKER_HEALTH_PORT: '',
      AI_ENABLED: '',
      AI_PROVIDER: '',
      AI_MONTHLY_BUDGET_USD: '',
      AI_MONTHLY_BUDGET_PER_ORG_USD: '',
      AI_MODEL_IMPORT_CHECK: '',
      AI_EFFORT_TRANSLATE: '',
      AI_JOB_TIMEOUT_MS: '',
      APP_ENV: '',
    });
    if (!result.ok) throw new Error(`expected valid env: ${JSON.stringify(result.issues)}`);
    expect(result.env.DATABASE_POOL_MAX).toBe(20);
    expect(result.env.WORKER_HEALTH_PORT).toBe(4100);
    expect(result.env.AI_ENABLED).toBe(true);
    expect(result.env.AI_PROVIDER).toBe('anthropic');
    expect(result.env.AI_MONTHLY_BUDGET_USD).toBe(20);
    expect(result.env.AI_MONTHLY_BUDGET_PER_ORG_USD).toBe(5);
    expect(result.env.AI_MODEL_IMPORT_CHECK).toBe('claude-haiku-5-5');
    expect(result.env.AI_EFFORT_TRANSLATE).toBe('low');
    expect(result.env.AI_JOB_TIMEOUT_MS).toBe(120_000);
    expect(result.env.APP_ENV).toBe('local');
  });

  it('rejects malformed values with a reason', () => {
    const issues = issuesFor('api', {
      ...example,
      API_PORT: 'eighty',
      SUPER_ADMIN_EMAILS: 'not an email',
    });
    expect(issues.map((issue) => issue.key).sort()).toEqual(['API_PORT', 'SUPER_ADMIN_EMAILS.0']);
  });

  it('coerces numbers, booleans and comma lists', () => {
    const result = parseEnv('api', {
      ...example,
      DATABASE_POOL_MAX: '7',
      AI_ENABLED: 'false',
      SUPER_ADMIN_EMAILS: 'a@radd.test, ,b@radd.test',
    });
    if (!result.ok) throw new Error('expected valid env');
    expect(result.env.DATABASE_POOL_MAX).toBe(7);
    expect(result.env.AI_ENABLED).toBe(false);
    expect(result.env.SUPER_ADMIN_EMAILS).toEqual(['a@radd.test', 'b@radd.test']);
  });

  it.each(['api', 'console', 'diner'] as const)(
    "reads %s's client address header as a lower-case header name, unset when empty",
    (app) => {
      const set = parseEnv(app, { ...example, CLIENT_IP_HEADER: 'CF-Connecting-IP' });
      if (!set.ok) throw new Error('expected valid env');
      expect(set.env.CLIENT_IP_HEADER).toBe('cf-connecting-ip');
      const unset = parseEnv(app, { ...example, CLIENT_IP_HEADER: '' });
      if (!unset.ok) throw new Error('expected valid env');
      expect(unset.env.CLIENT_IP_HEADER).toBeUndefined();
      expect(issuesFor(app, { ...example, CLIENT_IP_HEADER: 'bad header' })).toEqual([
        expect.objectContaining({ key: 'CLIENT_IP_HEADER' }),
      ]);
    },
  );

  it('needs the console and diner addresses, which decide the allowed origins (ADR-045)', () => {
    const keys = issuesFor('api', {
      ...example,
      CONSOLE_PUBLIC_URL: 'console',
      DINER_PUBLIC_URL: '',
    }).map((issue) => issue.key);
    expect(keys.sort()).toEqual(['CONSOLE_PUBLIC_URL', 'DINER_PUBLIC_URL']);
  });
});

describe('secrets outside local development', () => {
  const secretKeys = [
    'BETTER_AUTH_SECRET',
    'PARTICIPANT_TOKEN_SECRET',
    'DEVICE_COOKIE_SECRET',
    'RECEIPT_TOKEN_SECRET',
    'DINER_REVALIDATE_SECRET',
    'ACTOR_HASH_SECRET',
    'TRACE_SAMPLING_SECRET',
  ];

  it.each(['staging', 'production'])('rejects the change-me placeholders in %s', (appEnv) => {
    const issues = issuesFor('api', { ...example, APP_ENV: appEnv });
    expect(issues.map((issue) => issue.key).sort()).toEqual([...secretKeys].sort());
  });

  it('rejects short secrets and never echoes the value', () => {
    const issues = issuesFor('diner', {
      ...example,
      APP_ENV: 'production',
      DINER_REVALIDATE_SECRET: 'hunter2-hunter2',
      TRACE_SAMPLING_SECRET: REAL_SECRET,
    });
    expect(issues).toHaveLength(1);
    expect(JSON.stringify(issues)).not.toContain('hunter2');
  });

  it("holds the seed to the API's rule for the auth secret it shares", () => {
    expect(issuesFor('seed', { ...example, APP_ENV: 'staging' })).toEqual([
      expect.objectContaining({ key: 'BETTER_AUTH_SECRET' }),
    ]);
  });

  it('holds the console to the same rule for its one secret', () => {
    expect(issuesFor('console', { ...example, APP_ENV: 'production' })).toEqual([
      expect.objectContaining({ key: 'TRACE_SAMPLING_SECRET' }),
    ]);
  });

  it('accepts long random secrets in production', () => {
    const secrets = Object.fromEntries(secretKeys.map((key) => [key, REAL_SECRET]));
    expect(parseEnv('api', { ...example, ...secrets, APP_ENV: 'production' })).toMatchObject({
      ok: true,
    });
  });

  it('accepts placeholders in local and test', () => {
    expect(parseEnv('api', { ...example, APP_ENV: 'test' })).toMatchObject({ ok: true });
  });
});

describe('loadEnv / loadEnvOrExit', () => {
  it('throws a readable error naming each problem', () => {
    const { REDIS_URL: _redis, ...rest } = example;
    expect(() => loadEnv('worker', rest)).toThrow(EnvValidationError);
    expect(() => loadEnv('worker', rest)).toThrow(/REDIS_URL: is required/);
  });

  it('prints the problems and exits with status 1', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { DATABASE_URL_WORKER: _db, ...rest } = example;

    expect(() => loadEnvOrExit('worker', rest)).toThrow('process.exit');

    expect(exit).toHaveBeenCalledWith(1);
    expect(stderr.mock.calls.join('')).toContain('DATABASE_URL_WORKER: is required');
  });
});

describe('public (browser) env', () => {
  it.each(['diner', 'console'] as const)('exposes only browser-safe keys for %s', (app) => {
    const publicEnv = loadPublicEnv(app, { ...example, BETTER_AUTH_SECRET: REAL_SECRET });
    for (const key of Object.keys(publicEnv)) {
      expect(['APP_ENV', 'GIT_SHA'].includes(key) || key.startsWith('NEXT_PUBLIC_')).toBe(true);
    }
    expect(JSON.stringify(publicEnv)).not.toContain(REAL_SECRET);
  });

  it.each(['diner', 'console'] as const)('declares only browser-safe keys for %s', (app) => {
    for (const key of Object.keys(publicEnvSchemas[app].shape)) {
      expect(['APP_ENV', 'GIT_SHA'].includes(key) || key.startsWith('NEXT_PUBLIC_')).toBe(true);
    }
  });
});

describe("the AI's stand-in (ADR-075)", () => {
  const secrets = Object.fromEntries(
    Object.keys(example)
      .filter((key) => key.endsWith('_SECRET'))
      .map((key) => [key, REAL_SECRET]),
  );

  it.each(['staging', 'production'])('is refused in %s, by the API and the worker', (appEnv) => {
    for (const app of ['api', 'worker'] as const) {
      const server = { ...example, ...secrets, APP_ENV: appEnv };
      expect(parseEnv(app, server)).toMatchObject({ ok: true });
      expect(issuesFor(app, { ...server, AI_PROVIDER: 'mock' })).toEqual([
        expect.objectContaining({ key: 'AI_PROVIDER' }),
      ]);
    }
  });

  it('may answer on a laptop and in tests', () => {
    for (const appEnv of ['local', 'test']) {
      const result = parseEnv('worker', { ...example, APP_ENV: appEnv, AI_PROVIDER: 'mock' });
      expect(result.ok && result.env.AI_PROVIDER).toBe('mock');
    }
    expect(issuesFor('worker', { ...example, AI_PROVIDER: 'other' })).toEqual([
      expect.objectContaining({ key: 'AI_PROVIDER' }),
    ]);
  });

  it("starts from the owner's limits in the example file", () => {
    expect(example.AI_MONTHLY_BUDGET_USD).toBe('20');
    expect(example.AI_MONTHLY_BUDGET_PER_ORG_USD).toBe('5');
  });
});
