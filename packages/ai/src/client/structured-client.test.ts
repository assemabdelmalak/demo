import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { LlmError, type LlmRequest } from './llm-client.js';
import { type MockAnswer, MOCK_USAGE, MockTransport } from './mock.js';
import { StructuredLlmClient } from './structured-client.js';

const Dish = z.object({ name: z.string().max(20), price_text: z.string().nullable() });
const FATTOUSH = { name: 'فتوش', price_text: '٤٥٠٬٠٠٠ ل.ل' };
const PAGE: LlmRequest = {
  organizationId: '0193f0c0-0000-7000-8000-000000000001',
  feature: 'import.read',
  model: 'claude-sonnet-5-6',
  effort: 'medium',
  maxOutputTokens: 16_000,
  timeoutMs: 120_000,
  system: 'Copy the menu.',
  content: [{ type: 'text', text: 'page 1' }],
};

/** One answer after another, as the attempts come. */
function scripted(...answers: MockAnswer[]) {
  const left = [...answers];
  const transport = new MockTransport({
    'import.read': () => {
      const next = left.shift();
      if (!next) throw new Error('more attempts than answers');
      return next;
    },
  });
  return { transport, client: new StructuredLlmClient(transport) };
}

async function failureOf(promise: Promise<unknown>): Promise<LlmError> {
  const error: unknown = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof LlmError)) throw new Error(`expected an LlmError, got ${String(error)}`);
  return error;
}

describe('StructuredLlmClient', () => {
  it('returns checked data with the model, the tokens and the attempts', async () => {
    const { client, transport } = scripted({ data: FATTOUSH });
    await expect(client.createStructured(PAGE, Dish)).resolves.toEqual({
      data: FATTOUSH,
      model: 'claude-sonnet-5-6',
      usage: MOCK_USAGE,
      attempts: 1,
    });
    expect(transport.calls).toHaveLength(1);
  });

  it.each([
    ['refusal', { fail: 'refusal' }],
    ['max_tokens', { fail: 'max_tokens' }],
    ['schema_enforcement_failed', { fail: 'schema_enforcement_failed' }],
    ['broken JSON', { text: '{"name": "Fatt' }],
    ['no text at all', { text: '' }],
    ['a missing field', { data: { name: 'Fattoush' } }],
    ['a limit only we can check', { data: { name: 'x'.repeat(21), price_text: null } }],
  ] satisfies [string, MockAnswer][])(
    'throws the answer away and asks once more: %s',
    async (_name, bad) => {
      const { client, transport } = scripted(bad, { data: FATTOUSH });
      const answer = await client.createStructured(PAGE, Dish);
      expect(answer.data).toEqual(FATTOUSH);
      expect(answer.attempts).toBe(2);
      // The answer nobody used is billed too.
      expect(answer.usage.outputTokens).toBe(2 * MOCK_USAGE.outputTokens);
      expect(transport.calls).toHaveLength(2);
    },
  );

  it.each([
    ['refusal', { fail: 'refusal' }],
    ['max_tokens', { fail: 'max_tokens' }],
    ['schema_enforcement_failed', { fail: 'schema_enforcement_failed' }],
    ['invalid_answer', { data: { name: 'Fattoush' } }],
  ] satisfies [string, MockAnswer][])('gives up after the second %s', async (failure, bad) => {
    const { client, transport } = scripted(bad, bad);
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error).toMatchObject({ failure, attempts: 2, temporary: false, requestId: 'mock_2' });
    expect(error.usage?.inputTokens).toBe(2 * MOCK_USAGE.inputTokens);
    expect(transport.calls).toHaveLength(2);
  });

  it('counts a stop it does not know as no answer, even with good JSON in it', async () => {
    const reply = {
      stopReason: 'pause_turn',
      text: JSON.stringify(FATTOUSH),
      model: PAGE.model,
      usage: MOCK_USAGE,
    };
    const client = new StructuredLlmClient({ send: () => Promise.resolve(reply) });
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error).toMatchObject({ failure: 'unexpected_stop', reason: 'pause_turn' });
  });

  it('gives a cut-off answer twice the room, and any other the same', async () => {
    const cut = scripted({ fail: 'max_tokens' }, { data: FATTOUSH });
    await cut.client.createStructured(PAGE, Dish);
    expect(cut.transport.calls.map((call) => call.request.maxOutputTokens)).toEqual([
      16_000, 32_000,
    ]);
    const refused = scripted({ fail: 'refusal' }, { data: FATTOUSH });
    await refused.client.createStructured(PAGE, Dish);
    expect(refused.transport.calls[1]?.request.maxOutputTokens).toBe(16_000);
  });

  it.each(['timeout', 'unavailable', 'account', 'rejected'] as const)(
    'does not ask again when there was no answer: %s',
    async (fail) => {
      const { client, transport } = scripted({ fail });
      const error = await failureOf(client.createStructured(PAGE, Dish));
      expect(error.failure).toBe(fail);
      expect(error.temporary).toBe(fail === 'timeout' || fail === 'unavailable');
      expect(transport.calls).toHaveLength(1);
    },
  );

  it('keeps the cost of a thrown-away answer when the second call fails', async () => {
    const down = scripted({ fail: 'refusal' }, { fail: 'unavailable' });
    expect(await failureOf(down.client.createStructured(PAGE, Dish))).toMatchObject({
      failure: 'unavailable',
      attempts: 2,
      usage: MOCK_USAGE,
    });
    // Nobody knows what a call that ran out of time cost, so the sum is unknown too.
    const late = scripted({ fail: 'refusal' }, { fail: 'timeout' });
    expect((await failureOf(late.client.createStructured(PAGE, Dish))).usage).toBeNull();
  });

  it('never puts the words of the menu or the model into an error', async () => {
    const bad = { data: { name: 'Um Ali 03 123 456', price_text: 7 } };
    const { client } = scripted(bad, bad);
    const error = await failureOf(client.createStructured(PAGE, Dish));
    expect(error.reason).toBe('price_text: invalid_type');
    expect(`${error.message} ${JSON.stringify(error)}`).not.toMatch(/Um Ali|123|page 1|Copy/);
    expect(error.cause).toBeUndefined();
  });

  it('says so when a test forgot to script a feature', async () => {
    const client = new StructuredLlmClient(new MockTransport({}));
    await expect(client.createStructured(PAGE, Dish)).rejects.toThrow('no answer for import.read');
  });
});
