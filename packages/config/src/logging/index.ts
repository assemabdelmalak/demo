import type { LoggerOptions } from 'pino';

/**
 * Defence in depth behind the serializers below: never log credentials, cookies, one-time codes,
 * PINs, payment references or client IPs (CLAUDE §7, SEC §2).
 */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["proxy-authorization"]',
  'req.headers["x-forwarded-for"]',
  'req.headers["cf-connecting-ip"]',
  'req.headers["true-client-ip"]',
  'req.headers["x-real-ip"]',
  'req.headers.forwarded',
  'req.remoteAddress',
  'res.headers["set-cookie"]',
  'err.command',
  'error.command',
  'headers.authorization',
  'headers.cookie',
  'authorization',
  'cookie',
  'password',
  'token',
  'otp',
  'pin',
  'secret',
  'externalReference',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.otp',
  '*.pin',
  '*.secret',
  '*.apiKey',
  '*.externalReference',
  '*.*.password',
  '*.*.token',
  '*.*.otp',
  '*.*.pin',
  '*.*.externalReference',
] as const;

/** Request headers worth logging. Everything else (cookies, auth, forwarding/IP headers) is dropped. */
const LOGGED_REQUEST_HEADERS = ['user-agent', 'content-type', 'content-length', 'origin'] as const;

/**
 * Path segments that are themselves credentials. Receipt links carry a signed token in the path
 * (API §3), and a menu preview link its random token: the API's `/menu-previews/{token}` and
 * the diner's `/preview/{token}` (ADR-041). Add a pattern here whenever a route does the same.
 */
const SECRET_PATH_SEGMENTS: readonly RegExp[] = [
  // The API's `/public/receipts/{token}` and the diner's `/receipt/{token}`.
  /(\/receipts?\/)[^/]+/g,
  /(\/menu-previews\/)[^/]+/g,
  /(\/preview\/)[^/]+/g,
  // A table's printed code lets anyone join that table (security review of Phase 3, L8): the API's
  // `/public/tables/{code}` (and `…/join`) and the diner's `/t/{code}`.
  /(\/public\/tables\/)[^/]+/g,
  /(\/t\/)[^/]+/g,
];

interface SerializableRequest {
  id?: unknown;
  method?: string;
  url?: string;
  headers?: Record<string, unknown>;
}

/** Path without query string (it may carry tokens) and with secret path segments masked. */
export function safeUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const path = url.split('?', 1)[0] ?? '';
  return SECRET_PATH_SEGMENTS.reduce(
    (masked, pattern) => masked.replace(pattern, '$1[redacted]'),
    path,
  );
}

export function serializeRequest(req: SerializableRequest) {
  const headers: Record<string, unknown> = {};
  for (const name of LOGGED_REQUEST_HEADERS) {
    const value = req.headers?.[name];
    if (value !== undefined) headers[name] = value;
  }
  return { id: req.id, method: req.method, url: safeUrl(req.url), headers };
}

export function serializeResponse(res: { statusCode?: number }) {
  return { statusCode: res.statusCode };
}

/**
 * An error's text without the values of a failed database statement. Drizzle's error reads
 * `Failed query: <SQL with $1, $2…>\nparams: <every value sent>`, so any statement that fails, for
 * whatever reason, would write its payment reference, names and notes into the logs and Sentry
 * (security review of Phase 5, M1). The SQL itself holds no values and stays.
 */
export function withoutQueryValues(text: string): string {
  const query = text.indexOf('Failed query: ');
  const values = query === -1 ? -1 : text.indexOf('\nparams: ', query);
  return values === -1 ? text : `${text.slice(0, values)}\nparams: [redacted]`;
}

/** The stack starts with the message: only that is cut, and the frames after it stay. */
function safeStack({ stack, message }: Error): string | undefined {
  if (stack === undefined) return undefined;
  return message !== '' && stack.includes(message)
    ? stack.replace(message, () => withoutQueryValues(message))
    : withoutQueryValues(stack);
}

/**
 * Cuts those values out of the error itself, for whoever keeps its message and stack as they are: the
 * queue does, for days (security review of Phase 6). The same error, so its class and cause stay.
 */
export function cutQueryValues(err: unknown): void {
  if (!(err instanceof Error)) return;
  const message = withoutQueryValues(err.message);
  if (message === err.message) return;
  const stack = safeStack(err);
  err.message = message;
  if (stack !== undefined) err.stack = stack;
}

/**
 * Name, message, code, stack and cause only. Client libraries attach extra properties to errors;
 * ioredis, for one, puts the full command (key and value) on `err.command`, which would put
 * stored response bodies, tokens included, into the logs.
 */
export function serializeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { message: String(err) };
  const code = (err as { code?: unknown }).code;
  return {
    type: err.name,
    message: withoutQueryValues(err.message),
    ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
    stack: safeStack(err),
    ...(err.cause === undefined ? {} : { cause: serializeError(err.cause) }),
  };
}

export interface LoggerOptionsInput {
  service: string;
  level: string;
  /** Human-readable output for local development; JSON everywhere else. */
  pretty: boolean;
  release?: string;
}

export function loggerOptions({
  service,
  level,
  pretty,
  release,
}: LoggerOptionsInput): LoggerOptions {
  return {
    level,
    base: { service, ...(release ? { release } : {}) },
    redact: { paths: [...LOG_REDACT_PATHS], censor: '[redacted]' },
    serializers: { req: serializeRequest, res: serializeResponse, err: serializeError },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    ...(pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: { singleLine: true, translateTime: 'SYS:HH:MM:ss.l' },
          },
        }
      : {}),
  };
}
