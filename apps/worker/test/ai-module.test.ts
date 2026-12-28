import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { aiRoute, type LlmClient, MockTransport, StructuredLlmClient } from '@radd/ai';

import { AiModule, LLM_CLIENT } from '../src/ai/ai.module';
import { EnvModule } from '../src/config/env.module';
import { testEnv } from './env';

async function injected(env = testEnv(), llm?: LlmClient): Promise<LlmClient | null> {
  const module = await Test.createTestingModule({
    imports: [EnvModule.register(env), AiModule.register(llm)],
  }).compile();
  return module.get<LlmClient | null>(LLM_CLIENT);
}

describe('AiModule', () => {
  it('has no client without a key, so the worker runs with AI off', async () => {
    expect(await injected()).toBeNull();
    expect(await injected(testEnv({ ANTHROPIC_API_KEY: 'sk-test' }))).toBeInstanceOf(
      StructuredLlmClient,
    );
  });

  it("answers a job from the stand-in with the example environment's models", async () => {
    const transport = new MockTransport({ 'import.read': () => ({ data: { dishes: 3 } }) });
    const llm = await injected(testEnv(), new StructuredLlmClient(transport));
    const route = aiRoute(testEnv(), 'import.read');
    const answer = await llm?.createStructured(
      { ...route, system: 'Count.', content: [{ type: 'text', text: 'page' }] },
      z.object({ dishes: z.number() }),
    );
    expect(answer).toMatchObject({ data: { dishes: 3 }, model: 'claude-sonnet-5-6', attempts: 1 });
    expect(route).toMatchObject({
      effort: 'medium',
      maxOutputTokens: 16_000,
      timeoutMs: 120_000,
    });
  });
});
