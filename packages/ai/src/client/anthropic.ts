import Anthropic, { APIConnectionError, APIError, AnthropicError } from '@anthropic-ai/sdk';

import {
  type CallFailure,
  type JsonSchema,
  LlmError,
  type LlmImage,
  type LlmReply,
  type LlmRequest,
  type LlmText,
  type LlmTransport,
  type LlmUsage,
  NO_USAGE,
} from './llm-client.js';

export interface AnthropicOptions {
  apiKey: string;
  /** Tests answer in the API's place; nothing else sets it. */
  fetch?: typeof globalThis.fetch;
}

/** The SDK's own, with its backoff and `retry-after`, for a busy or failing service. */
const MAX_RETRIES = 2;

function toBlock(part: LlmImage | LlmText): Anthropic.ImageBlockParam | Anthropic.TextBlockParam {
  if (part.type === 'text') return { type: 'text', text: part.text };
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: part.mediaType,
      data: Buffer.from(part.data).toString('base64'),
    },
  };
}

function toUsage(usage: Anthropic.Usage): LlmUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

interface Failed {
  failure: CallFailure;
  usage: LlmUsage | null;
  reason: string;
}

/** Codes of a 429 that waiting a minute does not cure. */
const isSpendingLimit = (code: string | null) => code !== null && /spend_limit|on_hold/.test(code);

function classify(error: AnthropicError): Failed {
  if (!(error instanceof APIError) || error instanceof APIConnectionError) {
    return { failure: 'unavailable', usage: null, reason: error.name };
  }
  const { type, errorCode } = error;
  const status = error.status as number | undefined;
  const reason = [status, type, errorCode].filter(Boolean).join(' ') || error.name;
  // An error inside the stream has a type and no status, and comes after the model started.
  if (status === undefined) {
    const failure = type === 'invalid_request_error' ? 'rejected' : 'unavailable';
    return { failure, usage: null, reason };
  }
  if (status === 401 || status === 402 || status === 403 || isSpendingLimit(errorCode)) {
    return { failure: 'account', usage: NO_USAGE, reason };
  }
  if (status === 408 || status === 504) return { failure: 'unavailable', usage: null, reason };
  if (status === 409 || status === 429 || status >= 500) {
    return { failure: 'unavailable', usage: NO_USAGE, reason };
  }
  return { failure: 'rejected', usage: NO_USAGE, reason };
}

/**
 * Claude over Anthropic's Messages API, with its official SDK (ADR-075). Every option the SDK
 * would otherwise read from the environment is set here, so a stray variable can neither send
 * the key somewhere else nor put menu text into a log or a trace.
 */
export class AnthropicTransport implements LlmTransport {
  private readonly client: Anthropic;

  constructor({ apiKey, fetch }: AnthropicOptions) {
    this.client = new Anthropic({
      apiKey,
      baseURL: 'https://api.anthropic.com',
      maxRetries: MAX_RETRIES,
      logLevel: 'off',
      openTelemetry: { propagation: false, traces: false },
      ...(fetch ? { fetch } : {}),
    });
  }

  async send(request: LlmRequest, schema: JsonSchema): Promise<LlmReply> {
    // The SDK's timeout ends with the first byte of a stream, so the whole attempt has its own.
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort();
    }, request.timeoutMs);
    try {
      const stream = this.client.messages.stream(
        {
          model: request.model,
          max_tokens: request.maxOutputTokens,
          system: request.system,
          messages: [{ role: 'user', content: request.content.map(toBlock) }],
          output_config: {
            effort: request.effort,
            format: { type: 'json_schema', schema },
          },
        },
        { signal: deadline.signal, timeout: request.timeoutMs },
      );
      const message = await stream.finalMessage();
      const texts = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
      return {
        // Null only while a stream is running.
        stopReason: message.stop_reason ?? 'none',
        text: texts.at(-1) ?? '',
        model: message.model,
        usage: toUsage(message.usage),
        requestId: stream.request_id ?? undefined,
      };
    } catch (error) {
      if (!(error instanceof AnthropicError)) throw error;
      const failed: Failed = deadline.signal.aborted
        ? { failure: 'timeout', usage: null, reason: `${request.timeoutMs} ms` }
        : classify(error);
      throw new LlmError(failed.failure, {
        feature: request.feature,
        model: request.model,
        attempts: 1,
        usage: failed.usage,
        reason: failed.reason,
        requestId: (error instanceof APIError ? error.requestID : null) ?? undefined,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
