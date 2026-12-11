import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  type Failure,
  failureMessage,
  parseRetryAfter,
  runApi,
  runApiEmpty,
  isCode,
  runAuth,
  toApiFailure,
  toAuthFailure,
} from './auth-errors';

const catalogue = (locale: string) =>
  JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')) as {
    errors: Record<string, string>;
  };

describe('toAuthFailure', () => {
  it('keeps the Better Auth code and status', () => {
    expect(
      toAuthFailure({ status: 401, statusText: 'Unauthorized', code: 'INVALID_EMAIL_OR_PASSWORD' }),
    ).toEqual({ kind: 'code', code: 'INVALID_EMAIL_OR_PASSWORD', status: 401 });
  });

  it('reads the wait time the auth client folds into a 429', () => {
    expect(toAuthFailure({ status: 429, code: 'RATE_LIMITED', retryAfter: 7 })).toEqual({
      kind: 'rate-limited',
      retryAfterSeconds: 7,
    });
    expect(toAuthFailure({ status: 429, retryAfter: null })).toEqual({
      kind: 'rate-limited',
      retryAfterSeconds: null,
    });
  });

  it('treats a request that got no response as a network failure', () => {
    expect(toAuthFailure({ status: 500, statusText: 'Fetch Error' })).toEqual({ kind: 'network' });
    expect(toAuthFailure(new TypeError('Failed to fetch'))).toEqual({ kind: 'network' });
  });

  it('keeps a codeless error as unknown with its status', () => {
    expect(toAuthFailure({ status: 400, message: 'Invitation not found!' })).toEqual({
      kind: 'unknown',
      status: 400,
    });
  });
});

describe('toApiFailure', () => {
  it('reads the problem code, and Retry-After on a 429', () => {
    expect(
      toApiFailure({ code: 'ORG_LIMIT_REACHED' }, new Response(null, { status: 409 })),
    ).toEqual({ kind: 'code', code: 'ORG_LIMIT_REACHED', status: 409 });
    expect(
      toApiFailure(
        { code: 'RATE_LIMITED' },
        new Response(null, { status: 429, headers: { 'retry-after': '30' } }),
      ),
    ).toEqual({ kind: 'rate-limited', retryAfterSeconds: 30 });
    expect(toApiFailure(undefined, undefined)).toEqual({ kind: 'network' });
  });

  it('keeps the finer reason a code carries, such as an upload refusal', () => {
    expect(
      toApiFailure(
        { code: 'UPLOAD_REJECTED', reason: 'heic_not_supported', detail: 'HEIC photos…' },
        new Response(null, { status: 422 }),
      ),
    ).toEqual({ kind: 'code', code: 'UPLOAD_REJECTED', status: 422, reason: 'heic_not_supported' });
    expect(
      toApiFailure({ code: 'UPLOAD_REJECTED', reason: 7 }, new Response(null, { status: 422 })),
    ).toEqual({ kind: 'code', code: 'UPLOAD_REJECTED', status: 422 });
  });

  it('keeps the fields a validation failure names, never its text', () => {
    const problem = {
      code: 'VALIDATION_FAILED',
      errors: [
        { path: 'openingHours.2.close', message: 'Opening and closing times must differ' },
        { path: 'phone', message: 'Use 6 to 15 digits' },
        { path: 'phone', message: 'again' },
        { path: '(root)', message: 'Change at least one setting' },
        { message: 'no path' },
      ],
    };
    expect(toApiFailure(problem, new Response(null, { status: 400 }))).toEqual({
      kind: 'code',
      code: 'VALIDATION_FAILED',
      status: 400,
      fields: ['openingHours.2.close', 'phone'],
    });
    expect(
      toApiFailure(
        { code: 'VALIDATION_FAILED', errors: 'nope' },
        new Response(null, { status: 400 }),
      ),
    ).toEqual({ kind: 'code', code: 'VALIDATION_FAILED', status: 400 });
  });

  it('has a message for the restaurant settings codes', () => {
    for (const [code, key] of [
      ['SLUG_TAKEN', 'slugTaken'],
      ['SLUG_LOCKED', 'slugLocked'],
      ['VALIDATION_FAILED', 'validationFailed'],
      ['FORBIDDEN', 'forbidden'],
      ['NOT_FOUND', 'notFound'],
    ] as const) {
      expect(failureMessage({ kind: 'code', code, status: 409 }).key).toBe(key);
    }
  });
});

describe('parseRetryAfter', () => {
  it('accepts positive delta-seconds only', () => {
    expect(parseRetryAfter('12')).toBe(12);
    expect(parseRetryAfter(' 3 ')).toBe(3);
    for (const value of ['0', '-1', '1.5', 'Wed, 21 Oct 2015 07:28:00 GMT', '', null, undefined]) {
      expect(parseRetryAfter(value), String(value)).toBeNull();
    }
  });
});

describe('failureMessage', () => {
  it('maps known codes to specific messages', () => {
    expect(
      failureMessage({ kind: 'code', code: 'INVALID_EMAIL_OR_PASSWORD', status: 401 }),
    ).toEqual({ key: 'invalidCredentials' });
    expect(failureMessage({ kind: 'code', code: 'INVALID_OTP', status: 400 }).key).toBe(
      'invalidCode',
    );
    expect(failureMessage({ kind: 'code', code: 'ORG_LIMIT_REACHED', status: 409 }).key).toBe(
      'orgLimit',
    );
  });

  it('gives the wait time when it is known', () => {
    expect(failureMessage({ kind: 'rate-limited', retryAfterSeconds: 9 })).toEqual({
      key: 'rateLimited',
      values: { seconds: 9 },
    });
    expect(failureMessage({ kind: 'rate-limited', retryAfterSeconds: null }).key).toBe(
      'rateLimitedLater',
    );
  });

  it('never surfaces an unknown code, and tells server trouble apart', () => {
    expect(failureMessage({ kind: 'code', code: 'SOMETHING_NEW', status: 400 }).key).toBe(
      'generic',
    );
    expect(failureMessage({ kind: 'code', code: 'SOMETHING_NEW', status: 502 }).key).toBe(
      'unavailable',
    );
    expect(failureMessage({ kind: 'unknown', status: null }).key).toBe('generic');
    expect(failureMessage({ kind: 'network' }).key).toBe('network');
  });

  it('only uses keys both catalogues have', () => {
    const failures: Failure[] = [
      { kind: 'network' },
      { kind: 'rate-limited', retryAfterSeconds: 1 },
      { kind: 'rate-limited', retryAfterSeconds: null },
      { kind: 'unknown', status: 503 },
      ...[
        'INVALID_EMAIL_OR_PASSWORD',
        'EMAIL_NOT_VERIFIED',
        'INVALID_PASSWORD',
        'PASSWORD_TOO_SHORT',
        'PASSWORD_TOO_LONG',
        'INVALID_EMAIL',
        'INVALID_OTP',
        'OTP_EXPIRED',
        'TOO_MANY_ATTEMPTS',
        'INVALID_CODE',
        'INVALID_BACKUP_CODE',
        'INVALID_TWO_FACTOR_COOKIE',
        'ACCOUNT_TEMPORARILY_LOCKED',
        'INVITATION_NOT_FOUND',
        'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION',
        'ALREADY_A_MEMBER',
        'ORG_LIMIT_REACHED',
        'ORG_SUSPENDED',
        'UNAUTHENTICATED',
        'SERVICE_UNAVAILABLE',
      ].map((code): Failure => ({ kind: 'code', code, status: 400 })),
    ];
    for (const locale of ['en', 'ar']) {
      const { errors } = catalogue(locale);
      for (const failure of failures) {
        expect(errors[failureMessage(failure).key], `${locale} ${JSON.stringify(failure)}`).toEqual(
          expect.any(String),
        );
      }
    }
  });
});

describe('runAuth and runApi', () => {
  it('turn results and thrown errors into one shape', async () => {
    expect(await runAuth(() => Promise.resolve({ data: { ok: 1 }, error: null }))).toEqual({
      ok: true,
      data: { ok: 1 },
    });
    expect(
      await runAuth(() => Promise.resolve({ data: null, error: { status: 403, code: 'X' } })),
    ).toEqual({ ok: false, failure: { kind: 'code', code: 'X', status: 403 } });
    expect(await runAuth(() => Promise.reject(new TypeError('offline')))).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
    expect(
      await runApi(() =>
        Promise.resolve({ data: { id: 1 }, response: new Response(null, { status: 201 }) }),
      ),
    ).toEqual({ ok: true, data: { id: 1 } });
    expect(await runApi(() => Promise.reject(new TypeError('offline')))).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
  });

  it('reads a 204 as a success with no data, and keeps refusals', async () => {
    expect(
      await runApiEmpty(() => Promise.resolve({ response: new Response(null, { status: 204 }) })),
    ).toEqual({ ok: true, data: null });
    const refused = await runApiEmpty(() =>
      Promise.resolve({
        error: { code: 'CATEGORY_NOT_EMPTY' },
        response: new Response(null, { status: 409 }),
      }),
    );
    expect(refused).toEqual({
      ok: false,
      failure: { kind: 'code', code: 'CATEGORY_NOT_EMPTY', status: 409 },
    });
    expect(!refused.ok && isCode(refused.failure, 'CATEGORY_NOT_EMPTY')).toBe(true);
    expect(!refused.ok && isCode(refused.failure, 'NOT_FOUND')).toBe(false);
    expect(failureMessage({ kind: 'code', code: 'ORDER_OUT_OF_DATE', status: 409 })).toEqual({
      key: 'orderOutOfDate',
    });
  });
});
