import { type JsonSchema, type LlmRequest, type LlmUsage } from '../client/llm-client.js';

/** Nano-dollars for one token: $1 per million tokens is 1,000. Integers, like all our money. */
interface TokenPrices {
  input: number;
  output: number;
  cacheRead: number;
  /** The one-hour price, the dearer of the two: usage does not say which kind was written. */
  cacheWrite: number;
}

interface ModelPrices extends TokenPrices {
  /** Prices of the whole request once its prompt, cached tokens included, is longer than `over`. */
  longPrompt?: TokenPrices & { over: number };
}

const OPUS: ModelPrices = { input: 4_000, output: 20_000, cacheRead: 200, cacheWrite: 8_000 };
const SONNET: ModelPrices = { input: 2_000, output: 10_000, cacheRead: 100, cacheWrite: 4_000 };

/**
 * Anthropic's list prices, read on 2026-12-28 at
 * https://platform.claude.com/docs/en/about-claude/pricing. A model that is not here is never
 * called: add its prices together with its name in the environment.
 */
const PRICES: Readonly<Record<string, ModelPrices>> = {
  'claude-opus-5-6': OPUS,
  'claude-opus-5-5': OPUS,
  'claude-sonnet-5-6': SONNET,
  'claude-sonnet-5-5': SONNET,
  'claude-haiku-5-5': {
    input: 100,
    output: 500,
    cacheRead: 10,
    cacheWrite: 200,
    longPrompt: { over: 100_000, input: 500, output: 2_500, cacheRead: 50, cacheWrite: 1_000 },
  },
};

/** The most tokens one picture can count as on these models; larger ones are scaled down. */
const MAX_IMAGE_TOKENS = 4_784;
/** Around the request, and the provider's own words that explain the answer's format. */
const FIXED_PROMPT_TOKENS = 2_000;

const pricesOf = (model: string): ModelPrices | undefined =>
  Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;

/** Millionths of a dollar, rounded up, or null for a model without a price. */
export function costMicros(model: string, usage: LlmUsage): bigint | null {
  const prices = pricesOf(model);
  if (!prices) return null;
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = usage;
  const { longPrompt } = prices;
  const prompt = inputTokens + cacheReadTokens + cacheWriteTokens;
  const price = longPrompt && prompt > longPrompt.over ? longPrompt : prices;
  const nanos =
    inputTokens * price.input +
    outputTokens * price.output +
    cacheReadTokens * price.cacheRead +
    cacheWriteTokens * price.cacheWrite;
  return BigInt(Math.ceil(nanos / 1_000));
}

/**
 * The most one attempt can cost, or null for a model without a price. A token stands for at least
 * one byte of text, so the bytes bound the tokens in every script without asking the provider.
 */
export function highestCostMicros(request: LlmRequest, schema: JsonSchema): bigint | null {
  let inputTokens =
    FIXED_PROMPT_TOKENS +
    Buffer.byteLength(request.system) +
    // Once as the format itself, once in the words that explain it.
    2 * Buffer.byteLength(JSON.stringify(schema));
  for (const part of request.content) {
    inputTokens += part.type === 'image' ? MAX_IMAGE_TOKENS : Buffer.byteLength(part.text);
  }
  return costMicros(request.model, {
    inputTokens,
    outputTokens: request.maxOutputTokens,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
}
