import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { AnthropicTransport } from './anthropic.js';
import { createConfiguredLlmClient } from './configured.js';
import { LlmError, type LlmRequest } from './llm-client.js';
import { StructuredLlmClient } from './structured-client.js';

const Dish = z.object({ name: z.string(), price_text: z.string() });
const FATTOUSH = { name: 'Fattoush', price_text: '450,000 LL' };
const PAGE: LlmRequest = {
  feature: 'import.read',
  model: 'claude-sonnet-5-6',
  effort: 'medium',
  maxOutputTokens: 16_000,
  timeoutMs: 120_000,
  system: 'Copy the menu.',
  content: [
    { type: 'image', mediaType: 'image/jpeg', data: new Uint8Array([1, 2, 3]) },
    { type: 'text', text: 'page 1' },
  ],
};
// Not a real key; assembled so that no scanner takes it for one.
const KEY = ['sk', 'ant', 'test'].join('-');

const sse = (event: Record<string, unknown>) =>
  `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;

const started = sse({
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-6',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: {
      input_tokens: 7_800,
      output_tokens: 1,
      cache_read_input_tokens: 40,
      cache_creation_input_tokens: 5,
    },
  },
});

function block(index: number, type: 'text' | 'thinking', text: string): string {
  const empty = type === 'text' ? { type, text: '' } : { type, thinking: '', signature: '' };
  const delta =
    type === 'text' ? { type: 'text_delta', text } : { type: 'thinking_delta', thinking: text };
  return [
    sse({ type: 'content_block_start', index, content_block: empty }),
    sse({ type: 'content_block_delta', index, delta }),
    sse({ type: 'content_block_stop', index }),
  ].join('');
}

function finished(stopReason: string, outputTokens = 6_500): string {
  return (
    sse({
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: outputTokens },
    }) + sse({ type: 'message_stop' })
  );
}

const HEADERS = { 'content-type': 'text/event-stream', 'request-id': 'req_1' };
const stream = (...parts: string[]) => new Response(parts.join(''), { headers: HEADERS });
const good = () =>
  stream(
    started,
    block(0, 'thinking', ''),
    block(1, 'text', JSON.stringify(FATTOUSH)),
    finished('end_turn'),
  );
const refusedCall = (status: number, type: string, code?: string) =>
  new Response(
    JSON.stringify({
      type: 'error',
      error: {
        type,
        message: 'about Fattoush',
        ...(code ? { details: { error_code: code } } : {}),
      },
    }),
    { status, headers: { 'content-type': 'application/json', 'request-id': 'req_9' } },
  );

type Answer = () => Response | Promise<Response>;

/** The API's place is taken by `answers`, the last one repeating. Nothing reaches the network. */
function api(...answers: Answer[]) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
    });
    const answer = answers[Math.min(sent.length, answers.length) - 1]!;
    const signal = init?.signal;
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => {
        reject(new DOMException('aborted', 'AbortError'));
      });
      Promise.resolve(answer()).then(resolve, reject);
    });
  };
  const transport = new AnthropicTransport({ apiKey: KEY, fetch });
  return { sent, transport, client: new StructuredLlmClient(transport) };
}

/** Lets the clock run on while a call is waiting, and returns how it failed. */
async function failureOf(call: Promise<unknown>): Promise<LlmError> {
  const settled = call.then(
    () => null,
    (error: unknown) => error,
  );
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const error = await settled;
  if (!(error instanceof LlmError)) throw new Error(`expected an LlmError, got ${String(error)}`);
  return error;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('AnthropicTransport', () => {
  it('sends the page, the format and the effort, and nothing the models refuse', async () => {
    const { client, sent } = api(good);
    const answer = await client.createStructured(PAGE, Dish);
    expect(answer).toEqual({
      data: FATTOUSH,
      model: 'claude-sonnet-5-6',
      usage: {
        inputTokens: 7_800,
        outputTokens: 6_500,
        cacheReadTokens: 40,
        cacheWriteTokens: 5,
      },
      attempts: 1,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent[0]?.body).toEqual({
      model: 'claude-sonnet-5-6',
      max_tokens: 16_000,
      stream: true,
      system: 'Copy the menu.',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/jpeg', data: 'AQID' },
            },
            { type: 'text', text: 'page 1' },
          ],
        },
      ],
      output_config: {
        effort: 'medium',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: { name: { type: 'string' }, price_text: { type: 'string' } },
            required: ['name', 'price_text'],
            additionalProperties: false,
          },
        },
      },
    });
  });

  it('ignores variables that would move the key, or put menu text into a log or a trace', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://elsewhere.example');
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'other');
    vi.stubEnv('ANTHROPIC_LOG', 'debug');
    vi.stubEnv('ANTHROPIC_OPEN_TELEMETRY_TRACES_CONTENT_MODE', 'content');
    const logged = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const { client, sent } = api(good);
    await client.createStructured(PAGE, Dish);
    expect(new URL(sent[0]!.url).host).toBe('api.anthropic.com');
    const headers = [...sent[0]!.headers.entries()].flat().join(' ');
    expect(headers).toContain(KEY);
    expect(headers).not.toContain('other');
    expect(sent[0]!.headers.has('traceparent')).toBe(false);
    for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  });

  it.each(['refusal', 'max_tokens', 'schema_enforcement_failed'] as const)(
    'never uses an answer that stopped with %s, however good it looks',
    async (stop) => {
      const looksGood = () =>
        stream(started, block(0, 'text', JSON.stringify(FATTOUSH)), finished(stop, 10));
      const { client, sent } = api(looksGood);
      const error = await failureOf(client.createStructured(PAGE, Dish));
      expect(error).toMatchObject({ failure: stop, attempts: 2, requestId: 'req_1' });
      expect(error.usage?.outputTokens).toBe(20);
      expect(sent).toHaveLength(2);
    },
  );

  it('reads an answer that stopped with nothing in it', async () => {
    const { client } = api(() => stream(started, finished('refusal', 0)), good);
    await expect(client.createStructured(PAGE, Dish)).resolves.toMatchObject({
      data: FATTOUSH,
      attempts: 2,
    });
  });

  it('asks a busy service again, waiting as long as it says', async () => {
    const busy = () => {
      const answer = refusedCall(429, 'rate_limit_error');
      answer.headers.set('retry-after', '20');
      return answer;
    };
    const { client, sent } = api(busy, good);
    const call = client.createStructured(PAGE, Dish);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(call).resolves.toMatchObject({ data: FATTOUSH, attempts: 1 });
    expect(sent).toHaveLength(2);
  });

  it.each([
    [529, 'overloaded_error', undefined, 'unavailable', 3],
    [500, 'api_error', undefined, 'unavailable', 3],
    [429, 'rate_limit_error', undefined, 'unavailable', 3],
    [401, 'authentication_error', undefined, 'account', 1],
    [402, 'billing_error', undefined, 'account', 1],
    [403, 'permission_error', undefined, 'account', 1],
    [429, 'rate_limit_error', 'enforced_spend_limit_reached', 'account', 3],
    [400, 'invalid_request_error', undefined, 'rejected', 1],
    [404, 'not_found_error', undefined, 'rejected', 1],
    [413, 'request_too_large', undefined, 'rejected', 1],
  ])('turns %i %s (%s) into "%s" after %i calls', async (status, type, code, failure, calls) => {
    const { client, sent } = api(() => refusedCall(status, type, code));
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error).toMatchObject({ failure, attempts: 1, requestId: 'req_9' });
    expect(error.reason).toContain(String(status));
    // Refused before the model started: nothing is billed.
    expect(error.usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(error.message).not.toContain('Fattoush');
    expect(sent).toHaveLength(calls);
  });

  it('gives up on a service that cannot be reached, its cost unknown', async () => {
    const { client, sent } = api(() => Promise.reject(new TypeError('fetch failed')));
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error).toMatchObject({ failure: 'unavailable', usage: null });
    expect(sent).toHaveLength(3);
  });

  it('throws half an answer away when the service fails in the middle of it', async () => {
    const broken = sse({
      type: 'error',
      error: { type: 'overloaded_error', message: 'Overloaded' },
    });
    const { client, sent } = api(() => stream(started, broken));
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error).toMatchObject({ failure: 'unavailable', usage: null });
    expect(error.reason).toBe('overloaded_error');
    expect(sent).toHaveLength(1);
  });

  it('throws half an answer away when the connection ends in the middle of it', async () => {
    const { client } = api(() => stream(started, sse({ type: 'ping' })));
    expect(await failureOf(client.createStructured(PAGE, Dish))).toMatchObject({ usage: null });
  });

  it('stops at the time limit while waiting for the first word', async () => {
    const { client, sent } = api(() => new Promise<Response>(() => undefined));
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error).toMatchObject({ failure: 'timeout', temporary: true, usage: null });
    expect(sent).toHaveLength(1);
  });

  it('stops at the time limit when a started answer goes quiet', async () => {
    const quiet = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(started));
          },
        }),
        { headers: HEADERS },
      );
    const { client } = api(quiet);
    let error: unknown;
    const call = client.createStructured(PAGE, Dish).catch((caught: unknown) => {
      error = caught;
    });
    await vi.advanceTimersByTimeAsync(119_000);
    expect(error).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    await call;
    expect(error).toMatchObject({ failure: 'timeout', reason: '120000 ms' });
  });

  it('counts the wait for a busy service in the time limit', async () => {
    const { client, sent } = api(() => {
      const answer = refusedCall(529, 'overloaded_error');
      answer.headers.set('retry-after', '90');
      return answer;
    });
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error.failure).toBe('timeout');
    expect(sent).toHaveLength(2);
  });
});

describe('createConfiguredLlmClient', () => {
  it('is off without a key, whatever the environment holds', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', KEY);
    expect(createConfiguredLlmClient({})).toBeNull();
    expect(createConfiguredLlmClient({ ANTHROPIC_API_KEY: '' })).toBeNull();
    expect(createConfiguredLlmClient({ ANTHROPIC_API_KEY: KEY })).toBeInstanceOf(
      StructuredLlmClient,
    );
  });
});
