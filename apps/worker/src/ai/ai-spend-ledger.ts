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

/** Whole dollars for a calendar month (UTC). */
export interface AiBudgets {
  /** For every organisation together. */
  platformUsd: number;
  /** The most of it that one organisation may use. */
  organizationUsd: number;
}

const micros = (usd: number) => BigInt(usd) * 1_000_000n;

/** The month's AI spending in PostgreSQL, shared by every worker process (ADR-075). */
export class AiSpendLedger implements SpendLedger {
  private readonly logger = new Logger(AiSpendLedger.name);

  constructor(
    private readonly handle: DbHandle,
    private readonly budgets: AiBudgets,
  ) {}

  async reserve(request: SpendRequest): Promise<Reservation> {
    await this.settleExpired();
    const { organizationId, feature, model, maxCostMicros, timeoutMs } = request;
    return withTenant(this.handle.db, organizationId, async (tx): Promise<Reservation> => {
      if (!(await isFeatureEnabled(tx, 'ai'))) return { ok: false, reason: 'organization_off' };
      const reserved = await reserveAiSpend(tx, {
        organizationId,
        feature,
        model,
        maxCostMicros,
        budgetMicros: micros(this.budgets.platformUsd),
        organizationBudgetMicros: micros(this.budgets.organizationUsd),
        holdMs: timeoutMs + SETTLE_MARGIN_MS,
      });
      if (reserved.ok) return reserved;
      return {
        ok: false,
        reason: reserved.limit === 'platform' ? 'limit_reached' : 'organization_limit_reached',
      };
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
