import { type DynamicModule, Global, Module } from '@nestjs/common';

import { createConfiguredLlmClient, type LlmClient } from '@radd/ai';
import { type DbHandle } from '@radd/db';

import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { AiSpendLedger } from './ai-spend-ledger';

/**
 * Injection token for the worker's `LlmClient`. It is always there: when AI is switched off, has
 * no key or has reached its limit, a call throws an `AiDisabledError` and the job says so
 * (ADR-075). The worker is the only app that talks to a model.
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
              inject: [WORKER_ENV, WORKER_DB],
              useFactory: (env: WorkerEnv, db: DbHandle) =>
                createConfiguredLlmClient(
                  env,
                  new AiSpendLedger(db, {
                    platformUsd: env.AI_MONTHLY_BUDGET_USD,
                    organizationUsd: env.AI_MONTHLY_BUDGET_PER_ORG_USD,
                  }),
                ),
            },
      ],
      exports: [LLM_CLIENT],
    };
  }
}
