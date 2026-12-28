import { currentTenantScope, isFeatureEnabled } from '@radd/db';
import { DomainError } from '@radd/shared';

/**
 * Refuses with `409 AI_DISABLED` when AI is switched off, for everyone or for this organisation. A
 * missing key and the monthly limit are the worker's to know: it alone holds the key (ADR-075).
 */
export async function assertAiOn(env: { AI_ENABLED: boolean }, detail: string): Promise<void> {
  const scope = currentTenantScope();
  if (!scope) throw new Error('the AI switch is read in a tenant transaction');
  if (!env.AI_ENABLED || !(await isFeatureEnabled(scope.tx, 'ai'))) {
    throw new DomainError('AI_DISABLED', { detail });
  }
}
