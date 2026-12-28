import { describe, expect, it } from 'vitest';

import { AI_FEATURES } from './llm-client.js';
import { aiRoute, type AiRouteConfig } from './routes.js';

const config: AiRouteConfig = {
  AI_MODEL_IMPORT: 'read',
  AI_MODEL_IMPORT_FALLBACK: 'reread',
  AI_MODEL_IMPORT_CHECK: 'check',
  AI_MODEL_TRANSLATE: 'translate',
  AI_MODEL_ALLERGEN_SUGGEST: 'suggest',
  AI_EFFORT_IMPORT: 'high',
  AI_EFFORT_IMPORT_CHECK: 'low',
  AI_EFFORT_TRANSLATE: 'low',
  AI_EFFORT_ALLERGEN_SUGGEST: 'medium',
  AI_JOB_MAX_OUTPUT_TOKENS: 16_000,
  AI_JOB_TIMEOUT_MS: 120_000,
};

describe('aiRoute', () => {
  it("gives each feature its own model, and both readings of a page the import's effort", () => {
    expect(AI_FEATURES.map((feature) => aiRoute(config, feature))).toEqual(
      [
        ['import.read', 'read', 'high'],
        ['import.reread', 'reread', 'high'],
        ['import.check', 'check', 'low'],
        ['translate', 'translate', 'low'],
        ['allergens.suggest', 'suggest', 'medium'],
      ].map(([feature, model, effort]) => ({
        feature,
        model,
        effort,
        maxOutputTokens: 16_000,
        timeoutMs: 120_000,
      })),
    );
  });
});
