import { STAND_IN_ALLERGENS } from '../allergens/stand-in.js';
import { BudgetedTransport, type SpendLedger } from '../cost/budgeted-transport.js';
import { STAND_IN_PAGE_ANSWERS } from '../import/stand-in.js';
import { STAND_IN_TRANSLATION } from '../translate/stand-in.js';
import { AnthropicTransport } from './anthropic.js';
import { AiDisabledError, type AiOffReason, type LlmClient } from './llm-client.js';
import { type MockAnswers, MockTransport } from './mock.js';
import { StructuredLlmClient } from './structured-client.js';

export interface AiConfig {
  AI_ENABLED: boolean;
  /** `mock` is the stand-in; the environment's own check refuses it on a server. */
  AI_PROVIDER: 'anthropic' | 'mock';
  ANTHROPIC_API_KEY?: string | undefined;
}

/** What the stand-in answers when `AI_PROVIDER=mock`, for every feature. */
const STAND_IN_ANSWERS: MockAnswers = {
  ...STAND_IN_PAGE_ANSWERS,
  ...STAND_IN_TRANSLATION,
  ...STAND_IN_ALLERGENS,
};

/** Refuses every call for one reason, so that "off" reaches a job the same way a limit does. */
export class DisabledLlmClient implements LlmClient {
  constructor(private readonly reason: AiOffReason) {}

  createStructured(): Promise<never> {
    return Promise.reject(new AiDisabledError(this.reason));
  }
}

/**
 * The client the settings ask for. AI is optional at runtime (CLAUDE §3.4): switched off or
 * without a key it is a client that says so, and nothing else stops. The stand-in goes through
 * the money guard too, so that a developer or a browser test meets the limit as a user would.
 */
export function createConfiguredLlmClient(config: AiConfig, ledger: SpendLedger): LlmClient {
  if (!config.AI_ENABLED) return new DisabledLlmClient('switched_off');
  if (config.AI_PROVIDER === 'mock') {
    return new StructuredLlmClient(
      new BudgetedTransport(new MockTransport(STAND_IN_ANSWERS), ledger),
    );
  }
  const apiKey = config.ANTHROPIC_API_KEY;
  if (!apiKey) return new DisabledLlmClient('no_key');
  return new StructuredLlmClient(new BudgetedTransport(new AnthropicTransport({ apiKey }), ledger));
}
