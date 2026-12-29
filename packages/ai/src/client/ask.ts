import { type z } from 'zod';

import { costMicros } from '../cost/prices.js';
import {
  AiDisabledError,
  type AiFeature,
  type AiOffReason,
  type LlmClient,
  type LlmContent,
  LlmError,
  type LlmFailure,
  type LlmUsage,
} from './llm-client.js';
import { aiRoute, type AiRouteConfig } from './routes.js';

/** One question to one model: what it cost and how it ended, never what it said. */
export interface AiCall {
  feature: AiFeature;
  model: string;
  ms: number;
  /** Null when it may have been billed and nobody knows how much. */
  usage: LlmUsage | null;
  costMicros: number | null;
  /** Absent when it answered. */
  failure?: LlmFailure | 'off';
  reason?: string;
  requestId?: string;
}

export type Asked<T> = { data: T; model: string } | { error: AiDisabledError | LlmError };

/** Why there is nothing to use. `temporary`: the same question may be answered later. */
export type AiFailure =
  | { outcome: 'failed'; failure: LlmFailure; temporary: boolean }
  /** AI may not be used now; nothing is wrong with the question. */
  | { outcome: 'off'; reason: AiOffReason; temporary: boolean };

export interface AskerOptions {
  llm: LlmClient;
  config: AiRouteConfig;
  organizationId: string;
}

/** Asks for one piece of work and keeps the bill: every call is in `calls`, however it ended. */
export class Asker {
  readonly calls: AiCall[] = [];

  constructor(private readonly options: AskerOptions) {}

  async ask<T>(
    feature: AiFeature,
    system: string,
    content: readonly LlmContent[],
    schema: z.ZodType<T>,
  ): Promise<Asked<T>> {
    const { llm, config, organizationId } = this.options;
    const route = aiRoute(config, feature);
    const started = performance.now();
    const note = (model: string, usage: LlmUsage | null, ended: Partial<AiCall> = {}) => {
      const cost = usage && costMicros(route.model, usage);
      this.calls.push({
        feature,
        model,
        ms: Math.round(performance.now() - started),
        usage,
        costMicros: cost === null ? null : Number(cost),
        ...ended,
      });
    };
    try {
      const answer = await llm.createStructured(
        { ...route, organizationId, system, content },
        schema,
      );
      note(answer.model, answer.usage);
      return { data: answer.data, model: answer.model };
    } catch (error) {
      if (error instanceof AiDisabledError) {
        note(route.model, error.usage, { failure: 'off', reason: error.reason });
        return { error };
      }
      if (!(error instanceof LlmError)) throw error;
      const { failure, reason, requestId } = error;
      note(error.model, error.usage, {
        failure,
        ...(reason ? { reason } : {}),
        ...(requestId ? { requestId } : {}),
      });
      return { error };
    }
  }
}

const PARALLEL_REQUESTS = 3;

/** Whether every other request would end the same way. */
const isFinal = (failure: AiFailure) =>
  failure.outcome === 'off' || failure.failure === 'account' || failure.failure === 'unavailable';

/**
 * Sends each batch, a few at a time; `send` keeps what came back, or says why nothing did. Returns the
 * first failure: what the other batches brought counts all the same.
 */
export async function eachBatch<Batch>(
  batches: readonly Batch[],
  send: (batch: Batch) => Promise<AiFailure | null>,
): Promise<AiFailure | null> {
  const waiting = [...batches];
  let first: AiFailure | null = null;
  const work = async () => {
    for (let batch = waiting.shift(); batch !== undefined; batch = waiting.shift()) {
      const failure = await send(batch);
      if (!failure) continue;
      first ??= failure;
      if (isFinal(failure)) waiting.length = 0;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, work));
  return first;
}

export function failed(error: AiDisabledError | LlmError): AiFailure {
  return error instanceof AiDisabledError
    ? { outcome: 'off', reason: error.reason, temporary: error.temporary }
    : { outcome: 'failed', failure: error.failure, temporary: error.temporary };
}
