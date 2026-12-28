import { type DynamicModule, Global, Module } from '@nestjs/common';

import { createConfiguredLlmClient, type LlmClient } from '@radd/ai';

import { WORKER_ENV, type WorkerEnv } from '../config/env.module';

/**
 * Injection token for the worker's `LlmClient | null`: null when AI is off, and a job then says
 * so instead of failing (ADR-075). The worker is the only app that talks to a model.
 */
export const LLM_CLIENT = Symbol('LLM_CLIENT');

@Global()
@Module({})
export class AiModule {
  /** `llm` replaces the configured client, e.g. one on a `MockTransport` in tests. */
  static register(llm?: LlmClient): DynamicModule {
    return {
      module: AiModule,
      providers: [
        llm
          ? { provide: LLM_CLIENT, useValue: llm }
          : {
              provide: LLM_CLIENT,
              inject: [WORKER_ENV],
              useFactory: (env: WorkerEnv) => createConfiguredLlmClient(env),
            },
      ],
      exports: [LLM_CLIENT],
    };
  }
}
