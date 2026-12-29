import { AnthropicTransport } from '../client/anthropic.js';
import { AiDisabledError, type LlmTransport } from '../client/llm-client.js';
import { MockTransport } from '../client/mock.js';
import { StructuredLlmClient } from '../client/structured-client.js';
import { BudgetedTransport } from '../cost/budgeted-transport.js';
import { RunBudget } from './budget.js';
import { KeptAnswers } from './kept-answers.js';
import { type EvalMenu } from './run-import-eval.js';
import { type Env, type EvalSettings, refuseLive } from './settings.js';
import { simulatedAnswers } from './simulated-reader.js';

/**
 * - `simulated`: answers from the right answers, free;
 * - `live`: the real service, which costs money;
 * - `kept`: only the answers an earlier paid run kept, to judge them again for free.
 */
export type EvalReader = 'simulated' | 'live' | 'kept';

export interface EvalClientOptions {
  reader: EvalReader;
  env: Env;
  settings: EvalSettings;
  menus: readonly EvalMenu[];
  /** Lines an earlier run kept (`KeptAnswers`). */
  kept?: string | undefined;
}

/** The one place where the accuracy tests get hold of the real service. */
export function createEvalClient({ reader, env, settings, menus, kept }: EvalClientOptions) {
  const transport = (): LlmTransport => {
    if (reader === 'simulated') {
      return new MockTransport(simulatedAnswers(menus.flatMap(({ pages }) => pages)));
    }
    // A question nobody asked before ends the run instead of costing something.
    if (reader === 'kept') return { send: () => Promise.reject(new AiDisabledError('no_key')) };
    const refused = refuseLive(env);
    if (refused) throw new Error(`No paid run: ${refused}.`);
    return new AnthropicTransport({ apiKey: env.ANTHROPIC_API_KEY ?? '' });
  };
  const budget = new RunBudget(BigInt(Math.round(settings.EVAL_BUDGET_USD * 1_000_000)));
  const llm = new StructuredLlmClient(new BudgetedTransport(transport(), budget));
  return { answers: new KeptAnswers(llm, kept), budget };
}
