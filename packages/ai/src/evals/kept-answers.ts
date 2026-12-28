import { createHash } from 'node:crypto';

import { z } from 'zod';

import { answerSchema } from '../client/answer-schema.js';
import { type LlmAnswer, type LlmClient, type LlmRequest } from '../client/llm-client.js';

const keptSchema = z.object({
  key: z.string(),
  model: z.string(),
  usage: z.object({
    inputTokens: z.int(),
    outputTokens: z.int(),
    cacheReadTokens: z.int(),
    cacheWriteTokens: z.int(),
  }),
  attempts: z.int(),
  /** How long the model took, when it was asked. */
  ms: z.int(),
  data: z.unknown(),
});
type Kept = z.infer<typeof keptSchema>;

/** Everything that can change the answer, and nothing else. */
function keyOf(request: LlmRequest, format: unknown): string {
  const hash = createHash('sha256');
  const { model, effort, maxOutputTokens, system, content } = request;
  hash.update(JSON.stringify([model, effort, maxOutputTokens, system, format]));
  for (const part of content) {
    hash.update(`\0${part.type}\0`);
    hash.update(part.type === 'text' ? part.text : part.data);
  }
  return hash.digest('hex');
}

/**
 * Asks each question once in a run and keeps the answer. Ways of reading that differ only in one
 * part share the rest, which costs less and compares fairly. Kept as lines of JSON, a run's answers
 * can be judged again after the code or a rule changed, without paying for them again.
 */
export class KeptAnswers implements LlmClient {
  private readonly kept = new Map<string, Promise<Kept>>();

  constructor(
    private readonly llm: LlmClient,
    lines = '',
  ) {
    for (const line of lines.split('\n')) {
      if (line.trim() === '') continue;
      const answer = keptSchema.parse(JSON.parse(line));
      this.kept.set(answer.key, Promise.resolve(answer));
    }
  }

  /** For one page: the same client, which also says how long its answers took when first given. */
  forPage(): { llm: LlmClient; ms: Partial<Record<LlmRequest['feature'], number>> } {
    const ms: Partial<Record<LlmRequest['feature'], number>> = {};
    const llm: LlmClient = {
      createStructured: async (request, schema) => {
        const answer = await this.ask(request, schema);
        ms[request.feature] = answer.ms;
        return answer;
      },
    };
    return { llm, ms };
  }

  createStructured<T>(request: LlmRequest, schema: z.ZodType<T>): Promise<LlmAnswer<T>> {
    return this.ask(request, schema);
  }

  private async ask<T>(
    request: LlmRequest,
    schema: z.ZodType<T>,
  ): Promise<LlmAnswer<T> & { ms: number }> {
    const key = keyOf(request, answerSchema(schema));
    let answer = this.kept.get(key);
    if (!answer) {
      const started = performance.now();
      answer = this.llm.createStructured(request, schema).then((given) => ({
        key,
        ...given,
        ms: Math.round(performance.now() - started),
      }));
      this.kept.set(key, answer);
      // Only answers are kept: a failure may be over the next time.
      answer.catch(() => this.kept.delete(key));
    }
    const { model, usage, attempts, ms, data } = await answer;
    return { model, usage, attempts, ms, data: schema.parse(data) };
  }

  /** One answer a line. */
  async toLines(): Promise<string> {
    const all = await Promise.allSettled(this.kept.values());
    return all
      .flatMap((one) => (one.status === 'fulfilled' ? [`${JSON.stringify(one.value)}\n`] : []))
      .join('');
  }
}
