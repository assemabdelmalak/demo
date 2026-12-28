import { type z } from 'zod';

import { answerSchema } from './answer-schema.js';
import {
  AiDisabledError,
  type AnswerFailure,
  type LlmAnswer,
  type LlmClient,
  LlmError,
  type LlmReply,
  type LlmRequest,
  type LlmTransport,
  type LlmUsage,
  NO_USAGE,
} from './llm-client.js';

/** One more try when an answer cannot be used, then the caller hears about it (ADR-075). */
const MAX_ATTEMPTS = 2;
/** No answer of ours needs more; the models allow 128,000. */
const MAX_OUTPUT_TOKENS = 64_000;
const STOP_FAILURES: readonly string[] = [
  'refusal',
  'max_tokens',
  'schema_enforcement_failed',
] satisfies AnswerFailure[];

type Reading<T> =
  { ok: true; data: T } | { ok: false; failure: AnswerFailure; reason?: string | undefined };

function addUsage(total: LlmUsage | null, more: LlmUsage | null): LlmUsage | null {
  if (!total || !more) return null;
  return {
    inputTokens: total.inputTokens + more.inputTokens,
    outputTokens: total.outputTokens + more.outputTokens,
    cacheReadTokens: total.cacheReadTokens + more.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens + more.cacheWriteTokens,
  };
}

/** Where the check failed and which rule: never the value, which is the menu's own text. */
function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.join('.') || 'answer'}: ${issue.code}` : 'unknown';
}

/** An answer counts only when the model finished it and it passes the caller's schema. */
function read<T>(reply: LlmReply, schema: z.ZodType<T>): Reading<T> {
  const { stopReason, text } = reply;
  if (stopReason !== 'end_turn') {
    return STOP_FAILURES.includes(stopReason)
      ? { ok: false, failure: stopReason as AnswerFailure }
      : { ok: false, failure: 'unexpected_stop', reason: stopReason };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, failure: 'invalid_answer', reason: 'not JSON' };
  }
  const checked = schema.safeParse(json);
  return checked.success
    ? { ok: true, data: checked.data }
    : { ok: false, failure: 'invalid_answer', reason: firstIssue(checked.error) };
}

export class StructuredLlmClient implements LlmClient {
  constructor(private readonly transport: LlmTransport) {}

  async createStructured<T>(request: LlmRequest, schema: z.ZodType<T>): Promise<LlmAnswer<T>> {
    const format = answerSchema(schema);
    let usage: LlmUsage | null = NO_USAGE;
    let maxOutputTokens = request.maxOutputTokens;
    for (let attempt = 1; ; attempt += 1) {
      const reply = await this.send({ ...request, maxOutputTokens }, format, attempt, usage);
      usage = addUsage(usage, reply.usage);
      const reading = read(reply, schema);
      if (reading.ok) {
        return {
          data: reading.data,
          model: reply.model,
          usage: usage ?? reply.usage,
          attempts: attempt,
        };
      }
      if (attempt === MAX_ATTEMPTS) {
        throw new LlmError(reading.failure, {
          feature: request.feature,
          model: reply.model,
          attempts: attempt,
          usage,
          reason: reading.reason,
          requestId: reply.requestId,
        });
      }
      // The same room would cut the answer off at the same place.
      if (reading.failure === 'max_tokens') {
        maxOutputTokens = Math.max(
          maxOutputTokens,
          Math.min(maxOutputTokens * 2, MAX_OUTPUT_TOKENS),
        );
      }
    }
  }

  /** A call that fails after an answer was thrown away still reports what that answer cost. */
  private async send(
    request: LlmRequest,
    format: Parameters<LlmTransport['send']>[1],
    attempt: number,
    spent: LlmUsage | null,
  ): Promise<LlmReply> {
    try {
      return await this.transport.send(request, format);
    } catch (error) {
      if (attempt === 1) throw error;
      if (error instanceof AiDisabledError) throw new AiDisabledError(error.reason, spent);
      if (!(error instanceof LlmError)) throw error;
      throw new LlmError(error.failure, {
        feature: error.feature,
        model: error.model,
        attempts: attempt,
        usage: addUsage(spent, error.usage),
        reason: error.reason,
        requestId: error.requestId,
      });
    }
  }
}
