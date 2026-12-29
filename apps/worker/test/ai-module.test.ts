import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  aiRoute,
  DisabledLlmClient,
  type LlmClient,
  MockTransport,
  StructuredLlmClient,
} from '@radd/ai';
import { uuidv7 } from '@radd/shared';

import { AiModule, LLM_CLIENT } from '../src/ai/ai.module';
import { EnvModule } from '../src/config/env.module';
import { WorkerDbModule } from '../src/db/db.module';
import { testEnv } from './env';

async function injected(env = testEnv(), llm?: LlmClient): Promise<LlmClient> {
  const module = await Test.createTestingModule({
    imports: [EnvModule.register(env), WorkerDbModule, AiModule.register(llm)],
  }).compile();
  return module.get<LlmClient>(LLM_CLIENT);
}

describe('AiModule', () => {
  it('starts without a key or with AI switched off, and its client then says so', async () => {
    const key = { ANTHROPIC_API_KEY: 'sk-test' };
    expect(await injected()).toBeInstanceOf(DisabledLlmClient);
    expect(await injected(testEnv({ ...key, AI_ENABLED: 'false' }))).toBeInstanceOf(
      DisabledLlmClient,
    );
    expect(await injected(testEnv(key))).toBeInstanceOf(StructuredLlmClient);
  });

  it("answers a job from the stand-in with the example environment's models", async () => {
    const transport = new MockTransport({ 'import.read': () => ({ data: { dishes: 3 } }) });
    const llm = await injected(testEnv(), new StructuredLlmClient(transport));
    const route = aiRoute(testEnv(), 'import.read');
    const answer = await llm.createStructured(
      {
        ...route,
        organizationId: uuidv7(),
        system: 'Count.',
        content: [{ type: 'text', text: 'page' }],
      },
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
