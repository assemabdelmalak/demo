import { AnthropicTransport } from './anthropic.js';
import { type LlmClient } from './llm-client.js';
import { StructuredLlmClient } from './structured-client.js';

export interface AiConfig {
  ANTHROPIC_API_KEY?: string | undefined;
}

/**
 * The client the settings ask for, or null without a key: AI is optional at runtime (CLAUDE
 * §3.4), so a missing key switches its features off and stops nothing else.
 */
export function createConfiguredLlmClient(config: AiConfig): LlmClient | null {
  const apiKey = config.ANTHROPIC_API_KEY;
  return apiKey ? new StructuredLlmClient(new AnthropicTransport({ apiKey })) : null;
}
