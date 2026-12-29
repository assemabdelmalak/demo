import { z } from 'zod';

import { type AiRouteConfig } from '../client/routes.js';

const effort = z.enum(['low', 'medium', 'high']);
const positive = z.coerce.number().int().positive();

/** The accuracy tests run without the worker, so they read the few variables they need. */
export const evalSettingsSchema = z.object({
  AI_MODEL_IMPORT: z.string().min(1),
  AI_MODEL_IMPORT_FALLBACK: z.string().min(1),
  AI_MODEL_IMPORT_CHECK: z.string().min(1),
  AI_MODEL_TRANSLATE: z.string().min(1),
  AI_MODEL_ALLERGEN_SUGGEST: z.string().min(1),
  AI_EFFORT_IMPORT: effort,
  AI_EFFORT_IMPORT_CHECK: effort,
  AI_EFFORT_TRANSLATE: effort,
  AI_EFFORT_ALLERGEN_SUGGEST: effort,
  AI_JOB_MAX_OUTPUT_TOKENS: positive,
  AI_JOB_TIMEOUT_MS: positive,
  /** Dollars. The most one run may spend, whatever happens. */
  EVAL_BUDGET_USD: z.coerce.number().positive().max(50),
}) satisfies z.ZodType<AiRouteConfig>;
export type EvalSettings = z.infer<typeof evalSettingsSchema>;

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Why a paid run may not start, or null. A run costs money, so it takes a person each time: the
 * word `--live`, and on GitHub a run somebody started by hand, never a push, a pull request or a
 * timer, whatever a workflow file says (ADR-081).
 */
export function refuseLive(env: Env): string | null {
  if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
    return `a paid run is only started by hand, not by "${env.GITHUB_EVENT_NAME ?? 'unknown'}"`;
  }
  if (env.AI_ENABLED === 'false') return 'AI_ENABLED is false';
  if (!env.ANTHROPIC_API_KEY) return 'ANTHROPIC_API_KEY is not set';
  return null;
}
