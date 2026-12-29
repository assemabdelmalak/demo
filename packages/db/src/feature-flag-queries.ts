import { eq } from 'drizzle-orm';

import { FEATURE_FLAG_DEFAULTS, type FeatureFlag } from '@radd/shared';

import { type DbExecutor } from './client.js';
import { featureFlags } from './schema/platform.js';

/**
 * Whether a feature is on for the tenant of `tx`: its own row, else the global one, else the
 * default. Row Level Security shows an organisation those two rows only.
 */
export async function isFeatureEnabled(tx: DbExecutor, key: FeatureFlag): Promise<boolean> {
  const rows = await tx
    .select({ organizationId: featureFlags.organizationId, enabled: featureFlags.enabled })
    .from(featureFlags)
    .where(eq(featureFlags.key, key));
  const row = rows.find(({ organizationId }) => organizationId !== null) ?? rows[0];
  return row?.enabled ?? FEATURE_FLAG_DEFAULTS[key];
}
