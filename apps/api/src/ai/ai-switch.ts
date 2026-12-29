import { currentTenantScope, isFeatureEnabled } from '@radd/db';
import { DomainError } from '@radd/shared';

/** Whether AI is on, for everyone and for this organisation. */
export async function isAiOn(env: { AI_ENABLED: boolean }): Promise<boolean> {
  const scope = currentTenantScope();
  if (!scope) throw new Error('the AI switch is read in a tenant transaction');
  return env.AI_ENABLED && (await isFeatureEnabled(scope.tx, 'ai'));
}

/**
 * Refuses with `409 AI_DISABLED` when AI is switched off, for everyone or for this organisation. A
 * missing key and the monthly limit are the worker's to know: it alone holds the key (ADR-075).
 */
export async function assertAiOn(env: { AI_ENABLED: boolean }, detail: string): Promise<void> {
  if (!(await isAiOn(env))) {
    throw new DomainError('AI_DISABLED', { detail });
  }
}
