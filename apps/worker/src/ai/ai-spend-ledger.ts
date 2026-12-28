import { Logger } from '@nestjs/common';
import { captureException } from '@sentry/node';

import { type Reservation, type SpendLedger, type SpendRequest } from '@radd/ai';
import {
  type DbHandle,
  isFeatureEnabled,
  listExpiredAiSpendHolds,
  reserveAiSpend,
  settleAiSpend,
  withTenant,
} from '@radd/db';

/** An attempt ends at its own time limit; this is for settling it, on a busy machine too. */
const SETTLE_MARGIN_MS = 60_000;
const EXPIRED_BATCH = 100;

/** The month's AI spending in PostgreSQL, shared by every worker process (ADR-075). */
export class AiSpendLedger implements SpendLedger {
  private readonly logger = new Logger(AiSpendLedger.name);
  private readonly budgetMicros: bigint;

  constructor(
    private readonly handle: DbHandle,
    budgetUsd: number,
  ) {
    this.budgetMicros = BigInt(budgetUsd) * 1_000_000n;
  }

  async reserve(request: SpendRequest): Promise<Reservation> {
    await this.settleExpired();
    const { organizationId, feature, model, maxCostMicros, timeoutMs } = request;
    return withTenant(this.handle.db, organizationId, async (tx): Promise<Reservation> => {
      if (!(await isFeatureEnabled(tx, 'ai'))) return { ok: false, reason: 'organization_off' };
      const holdId = await reserveAiSpend(tx, {
        organizationId,
        feature,
        model,
        maxCostMicros,
        budgetMicros: this.budgetMicros,
        holdMs: timeoutMs + SETTLE_MARGIN_MS,
      });
      return holdId === null ? { ok: false, reason: 'limit_reached' } : { ok: true, holdId };
    });
  }

  async settle(organizationId: string, holdId: string, costMicros: bigint | null): Promise<void> {
    await withTenant(this.handle.db, organizationId, (tx) =>
      settleAiSpend(tx, { organizationId, holdId, costMicros }),
    );
  }

  onError(error: unknown, step: 'reserve' | 'settle'): void {
    this.logger.error({ err: error, step }, 'the AI spending could not be read or written');
    captureException(error, { tags: { aiSpend: step } });
  }

  /**
   * Holds left by a worker that died: they stop blocking the budget and count as spent in full,
   * because the call may have been billed and nobody is left to say how much.
   */
  private async settleExpired(): Promise<void> {
    for (const { organizationId, holdId } of await listExpiredAiSpendHolds(
      this.handle.db,
      EXPIRED_BATCH,
    )) {
      await this.settle(organizationId, holdId, null);
      this.logger.warn({ organizationId, holdId }, 'an AI call never ended; counted in full');
    }
  }
}
