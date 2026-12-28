import { type AiEffort, type AiFeature, type LlmRequest } from './llm-client.js';

/** The worker's variables that choose models, effort and limits (`.env.example`, "AI"). */
export interface AiRouteConfig {
  AI_MODEL_IMPORT: string;
  AI_MODEL_IMPORT_FALLBACK: string;
  AI_MODEL_IMPORT_CHECK: string;
  AI_MODEL_TRANSLATE: string;
  AI_MODEL_ALLERGEN_SUGGEST: string;
  AI_EFFORT_IMPORT: AiEffort;
  AI_EFFORT_IMPORT_CHECK: AiEffort;
  AI_EFFORT_TRANSLATE: AiEffort;
  AI_EFFORT_ALLERGEN_SUGGEST: AiEffort;
  AI_JOB_MAX_OUTPUT_TOKENS: number;
  AI_JOB_TIMEOUT_MS: number;
}

export type AiRoute = Pick<
  LlmRequest,
  'feature' | 'model' | 'effort' | 'maxOutputTokens' | 'timeoutMs'
>;

/** The half of a request that settings decide (AI_ARCHITECTURE §B3). */
export function aiRoute(config: AiRouteConfig, feature: AiFeature): AiRoute {
  const choices: Record<AiFeature, readonly [model: string, effort: AiEffort]> = {
    'import.read': [config.AI_MODEL_IMPORT, config.AI_EFFORT_IMPORT],
    'import.reread': [config.AI_MODEL_IMPORT_FALLBACK, config.AI_EFFORT_IMPORT],
    'import.check': [config.AI_MODEL_IMPORT_CHECK, config.AI_EFFORT_IMPORT_CHECK],
    translate: [config.AI_MODEL_TRANSLATE, config.AI_EFFORT_TRANSLATE],
    'allergens.suggest': [config.AI_MODEL_ALLERGEN_SUGGEST, config.AI_EFFORT_ALLERGEN_SUGGEST],
  };
  const [model, effort] = choices[feature];
  return {
    feature,
    model,
    effort,
    maxOutputTokens: config.AI_JOB_MAX_OUTPUT_TOKENS,
    timeoutMs: config.AI_JOB_TIMEOUT_MS,
  };
}
