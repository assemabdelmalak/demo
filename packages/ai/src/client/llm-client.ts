import { type z } from 'zod';

/** What an AI call is for: it picks the model (`routes.ts`) and names the call in logs and costs. */
export const AI_FEATURES = [
  'import.read',
  'import.reread',
  'import.check',
  'translate',
  'allergens.suggest',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export type AiEffort = 'low' | 'medium' | 'high';

export interface LlmImage {
  type: 'image';
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Uint8Array;
}
export interface LlmText {
  type: 'text';
  text: string;
}

export type LlmContent = LlmImage | LlmText;

export interface LlmRequest {
  /** Who the call is for: it is charged to them and obeys their switch. Never sent to a provider. */
  organizationId: string;
  feature: AiFeature;
  model: string;
  effort: AiEffort;
  /** The model's thinking counts too: leave about twice the room the answer needs. */
  maxOutputTokens: number;
  /** For one attempt, the wait for a busy service included. */
  timeoutMs: number;
  system: string;
  /** Images before the text that speaks of them. */
  content: readonly LlmContent[];
}

/** Tokens as the provider bills them. Thinking is part of `outputTokens`. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const NO_USAGE: LlmUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export interface LlmAnswer<T> {
  /** Checked against the caller's schema, its limits included. */
  data: T;
  /** The model that answered. */
  model: string;
  /** Every attempt together: an answer that was thrown away is billed as well. */
  usage: LlmUsage;
  attempts: number;
}

/**
 * The one way features reach a model (ADR-075). It returns checked data, or throws an
 * `AiDisabledError` when AI may not be used now and an `LlmError` for everything else; callers
 * never see a half answer.
 */
export interface LlmClient {
  createStructured<T>(request: LlmRequest, schema: z.ZodType<T>): Promise<LlmAnswer<T>>;
}

/**
 * The model answered, and the answer cannot be used:
 * - `refusal`: it declined;
 * - `max_tokens`: it was cut off;
 * - `schema_enforcement_failed`: the provider could not make it fit the format;
 * - `invalid_answer`: it ended normally and our own check refused it;
 * - `unexpected_stop`: it stopped for a reason this client does not know.
 */
export const ANSWER_FAILURES = [
  'refusal',
  'max_tokens',
  'schema_enforcement_failed',
  'invalid_answer',
  'unexpected_stop',
] as const;
export type AnswerFailure = (typeof ANSWER_FAILURES)[number];

/**
 * There is no answer:
 * - `timeout`: none within `timeoutMs`;
 * - `unavailable`: the service was busy, failed or could not be reached, after the retries;
 * - `account`: the key, the billing or a spending limit; the owner has to act;
 * - `rejected`: the request itself was refused, e.g. a wrong model name or an unreadable image.
 */
export const CALL_FAILURES = ['timeout', 'unavailable', 'account', 'rejected'] as const;
export type CallFailure = (typeof CALL_FAILURES)[number];

export type LlmFailure = AnswerFailure | CallFailure;

export interface LlmErrorDetails {
  feature: AiFeature;
  model: string;
  attempts: number;
  /** Null when a call may have been billed and nothing says how much. */
  usage: LlmUsage | null;
  /** A status, an error type or the place of a wrong field: never words of the menu or the model. */
  reason?: string | undefined;
  /** The provider's ID of the last request, to quote to its support. */
  requestId?: string | undefined;
}

/**
 * Carries no `cause`: the provider's own error can repeat parts of the request, and errors reach
 * the logs, Sentry and the queue.
 */
export class LlmError extends Error {
  override readonly name = 'LlmError';
  readonly feature: AiFeature;
  readonly model: string;
  readonly attempts: number;
  readonly usage: LlmUsage | null;
  readonly reason: string | undefined;
  readonly requestId: string | undefined;

  constructor(
    readonly failure: LlmFailure,
    details: LlmErrorDetails,
  ) {
    const { feature, model, attempts, usage, reason, requestId } = details;
    super(
      `${feature} on ${model}: ${failure}${reason ? ` (${reason})` : ''}, attempts: ${attempts}` +
        (requestId ? `, request ${requestId}` : ''),
    );
    this.feature = feature;
    this.model = model;
    this.attempts = attempts;
    this.usage = usage;
    this.reason = reason;
    this.requestId = requestId;
  }

  /** Whether the same call may work later without anyone changing something. */
  get temporary(): boolean {
    return this.failure === 'timeout' || this.failure === 'unavailable';
  }
}

/**
 * Why nothing was sent:
 * - `switched_off`: `AI_ENABLED=false`;
 * - `no_key`: no key is set;
 * - `organization_off`: this organisation's switch;
 * - `limit_reached`: what is left of this month's budget does not cover the call;
 * - `organization_limit_reached`: what is left of this organisation's part of it does not;
 * - `spend_unknown`: the month's spending could not be read or written;
 * - `no_price`: the model has no entry in the price table.
 */
export const AI_OFF_REASONS = [
  'switched_off',
  'no_key',
  'organization_off',
  'limit_reached',
  'organization_limit_reached',
  'spend_unknown',
  'no_price',
] as const;
export type AiOffReason = (typeof AI_OFF_REASONS)[number];

/** The one answer to "AI may not be used now", whatever the reason: the feature says it is off. */
export class AiDisabledError extends Error {
  override readonly name = 'AiDisabledError';
  readonly code = 'AI_DISABLED';

  constructor(
    readonly reason: AiOffReason,
    /** What an earlier attempt of the same call cost; null when nobody knows. */
    readonly usage: LlmUsage | null = NO_USAGE,
  ) {
    super(`AI is off: ${reason}`);
  }

  /** Whether the same call may work later without anyone changing something. */
  get temporary(): boolean {
    return this.reason === 'spend_unknown';
  }
}

export type JsonSchema = Record<string, unknown>;

/** What a provider sent back for one attempt, before anything is trusted. */
export interface LlmReply {
  stopReason: string;
  /** The answer's text; empty when there is none. */
  text: string;
  model: string;
  usage: LlmUsage;
  requestId?: string | undefined;
}

/**
 * One attempt at one provider. `StructuredLlmClient` decides what counts as an answer, so every
 * provider and the stand-in obey the same rules, and `BudgetedTransport` sees each attempt that
 * costs money.
 */
export interface LlmTransport {
  /** Throws an `LlmError` with a `CallFailure` when there is no reply, or an `AiDisabledError`. */
  send(request: LlmRequest, schema: JsonSchema): Promise<LlmReply>;
}
