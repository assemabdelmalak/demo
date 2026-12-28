import { describe, expect, it } from 'vitest';

import { type LlmRequest, NO_USAGE } from '../client/llm-client.js';
import { costMicros, highestCostMicros } from './prices.js';

const MILLION = 1_000_000;

describe('costMicros', () => {
  // Dollars per million tokens, as the price list prints them: input, output, cache read, write.
  it.each([
    ['claude-opus-5-6', 4, 20, 0.2, 8],
    ['claude-opus-5-5', 4, 20, 0.2, 8],
    ['claude-sonnet-5-6', 2, 10, 0.1, 4],
    ['claude-sonnet-5-5', 2, 10, 0.1, 4],
    // A million tokens is a long prompt here, so its written tokens are looked at below.
    ['claude-haiku-5-5', 0.5, 0.5, 0.05, 1],
  ])('prices every kind of token of %s', (model, input, output, cacheRead, cacheWrite) => {
    const cost = (usage: Partial<typeof NO_USAGE>) => costMicros(model, { ...NO_USAGE, ...usage });
    const dollars = (amount: number) => BigInt(Math.round(amount * MILLION));
    expect(cost({ inputTokens: MILLION })).toBe(dollars(input));
    expect(cost({ outputTokens: MILLION })).toBe(dollars(output));
    expect(cost({ cacheReadTokens: MILLION })).toBe(dollars(cacheRead));
    expect(cost({ cacheWriteTokens: MILLION })).toBe(dollars(cacheWrite));
  });

  it("adds them up: one page of the plan's estimate", () => {
    const usage = { ...NO_USAGE, inputTokens: 7_800, outputTokens: 6_500 };
    expect(costMicros('claude-sonnet-5-6', usage)).toBe(80_600n);
  });

  it('charges Haiku the higher prices for all of a request over 100,000 prompt tokens', () => {
    const at = (inputTokens: number, cacheReadTokens = 0) =>
      costMicros('claude-haiku-5-5', {
        ...NO_USAGE,
        inputTokens,
        cacheReadTokens,
        outputTokens: 10_000,
      });
    expect(at(100_000)).toBe(10_000n + 5_000n);
    expect(at(100_001)).toBe(50_001n + 25_000n);
    // Cached tokens count in the length of the prompt too.
    expect(at(60_000, 60_000)).toBe(30_000n + 3_000n + 25_000n);
  });

  it('rounds a part of a millionth up, and nothing costs nothing', () => {
    expect(costMicros('claude-haiku-5-5', { ...NO_USAGE, cacheReadTokens: 1 })).toBe(1n);
    expect(costMicros('claude-haiku-5-5', NO_USAGE)).toBe(0n);
  });

  it.each(['claude-sonnet-9', '', 'toString', 'claude-sonnet-5-6 '])(
    'has no price for %j',
    (model) => {
      expect(costMicros(model, NO_USAGE)).toBeNull();
    },
  );
});

describe('highestCostMicros', () => {
  const request: LlmRequest = {
    organizationId: '0193f0c0-0000-7000-8000-000000000001',
    feature: 'import.read',
    model: 'claude-sonnet-5-6',
    effort: 'medium',
    maxOutputTokens: 16_000,
    timeoutMs: 120_000,
    system: '',
    content: [],
  };
  const highest = (change: Partial<LlmRequest>, schema = {}) =>
    highestCostMicros({ ...request, ...change }, schema)!;
  const base = highest({});

  it('covers all the room for the answer', () => {
    expect(base).toBeGreaterThan(160_000n);
    expect(highest({ maxOutputTokens: 32_000 }) - base).toBe(160_000n);
  });

  it('counts every byte of the text, so Arabic is never short', () => {
    const text = 'فتوش';
    expect(highest({ system: text }) - base).toBe(16n);
    expect(highest({ content: [{ type: 'text', text }] }) - base).toBe(16n);
  });

  it('counts a picture as large as the model reads it, and the format twice', () => {
    const page = { type: 'image', mediaType: 'image/jpeg', data: new Uint8Array(9) } as const;
    expect(highest({ content: [page, page] }) - base).toBe(2n * 2n * 4_784n);
    expect(highest({}, { type: 'object' }) - base).toBe(2n * 2n * BigInt('{"type":""}'.length + 4));
  });

  it('has no price for a model that is not in the table', () => {
    expect(highestCostMicros({ ...request, model: 'claude-next' }, {})).toBeNull();
  });
});
