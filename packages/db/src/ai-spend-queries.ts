import { and, eq, sql } from 'drizzle-orm';

import { type DbExecutor } from './client.js';
import { aiSpend, aiSpendHolds, usageCounters } from './schema/platform.js';

/**
 * The AI budget (ADR-075). `reserveAiSpend` and `settleAiSpend` run in the organisation's own
 * tenant transaction. Amounts are millionths of a dollar; months and clocks are the database's,
 * in UTC, so workers whose clocks differ keep the same books.
 */

export interface NewAiSpendHold {
  organizationId: string;
  feature: string;
  model: string;
  maxCostMicros: bigint;
  budgetMicros: bigint;
  /** How long the call can run at most. */
  holdMs: number;
}

/**
 * Sets a call's highest cost aside, or returns null when that would pass the month's budget. The
 * check and the change are one statement on the month's row: calls that start at the same moment
 * queue for it, and each one sees what the one before has set aside.
 */
export async function reserveAiSpend(
  tx: DbExecutor,
  { budgetMicros, holdMs, ...hold }: NewAiSpendHold,
): Promise<string | null> {
  const month = sql<string>`to_char(now() at time zone 'utc', 'YYYY-MM')`;
  await tx.insert(aiSpend).values({ month }).onConflictDoNothing();
  const [reserved] = await tx
    .update(aiSpend)
    .set({ reservedMicros: sql`${aiSpend.reservedMicros} + ${hold.maxCostMicros}` })
    .where(
      and(
        eq(aiSpend.month, month),
        sql`${aiSpend.spentMicros} + ${aiSpend.reservedMicros} + ${hold.maxCostMicros} <= ${budgetMicros}`,
      ),
    )
    .returning({ month: aiSpend.month });
  if (!reserved) return null;
  const [row] = await tx
    .insert(aiSpendHolds)
    .values({
      ...hold,
      month: reserved.month,
      expiresAt: sql`now() + make_interval(secs => ${holdMs / 1000})`,
    })
    .returning({ id: aiSpendHolds.id });
  if (!row) throw new Error('hold insert returned no row');
  return row.id;
}

export interface AiSpendSettlement {
  organizationId: string;
  holdId: string;
  /** Null when nobody knows: the whole hold counts as spent. */
  costMicros: bigint | null;
}

/**
 * Replaces a hold by what the call cost, for the platform and for the organisation, in the month
 * the call started in. False when the hold is gone: it was settled before, and counts once.
 */
export async function settleAiSpend(
  tx: DbExecutor,
  { organizationId, holdId, costMicros }: AiSpendSettlement,
): Promise<boolean> {
  const [hold] = await tx
    .delete(aiSpendHolds)
    .where(eq(aiSpendHolds.id, holdId))
    .returning({ month: aiSpendHolds.month, maxCostMicros: aiSpendHolds.maxCostMicros });
  if (!hold) return false;
  const cost = costMicros ?? hold.maxCostMicros;
  await tx
    .update(aiSpend)
    .set({
      reservedMicros: sql`${aiSpend.reservedMicros} - ${hold.maxCostMicros}`,
      spentMicros: sql`${aiSpend.spentMicros} + ${cost}`,
    })
    .where(eq(aiSpend.month, hold.month));
  if (cost > 0n) {
    await tx
      .insert(usageCounters)
      .values({ organizationId, period: hold.month, aiCostMicros: cost })
      .onConflictDoUpdate({
        target: [usageCounters.organizationId, usageCounters.period],
        // Qualified by hand: `excluded` has a column of the same name.
        set: { aiCostMicros: sql`usage_counters.ai_cost_micros + ${cost}` },
      });
  }
  return true;
}

/**
 * Holds of every organisation whose call must be over: its worker died before settling it.
 * Worker only; settle each one in its own organisation's transaction.
 */
export async function listExpiredAiSpendHolds(
  db: DbExecutor,
  limit: number,
): Promise<{ organizationId: string; holdId: string }[]> {
  const { rows } = await db.execute<{ organization_id: string; hold_id: string }>(
    sql`select organization_id, hold_id from worker_expired_ai_spend_holds(${limit})`,
  );
  return rows.map((row) => ({ organizationId: row.organization_id, holdId: row.hold_id }));
}
