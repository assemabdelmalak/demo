import { eq, sql } from 'drizzle-orm';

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
  /** For every organisation together. */
  budgetMicros: bigint;
  /** The most of it that one organisation may use. */
  organizationBudgetMicros: bigint;
  /** How long the call can run at most. */
  holdMs: number;
}

/** `limit`: whose budget does not cover the call. */
export type AiSpendReservation =
  { ok: true; holdId: string } | { ok: false; limit: 'platform' | 'organization' };

/**
 * Sets a call's highest cost aside, unless that would pass the month's budget or the
 * organisation's part of it. The month's row is locked first: calls that start at the same moment
 * queue for it, and each one then reads what the ones before have set aside.
 */
export async function reserveAiSpend(
  tx: DbExecutor,
  { budgetMicros, organizationBudgetMicros, holdMs, ...hold }: NewAiSpendHold,
): Promise<AiSpendReservation> {
  const month = sql<string>`to_char(now() at time zone 'utc', 'YYYY-MM')`;
  await tx.insert(aiSpend).values({ month }).onConflictDoNothing();
  const [platform] = await tx.select().from(aiSpend).where(eq(aiSpend.month, month)).for('update');
  if (!platform) throw new Error('month insert left no row');
  const own = await organizationAiSpend(tx, hold.organizationId, platform.month);
  if (own + hold.maxCostMicros > organizationBudgetMicros) {
    return { ok: false, limit: 'organization' };
  }
  if (platform.spentMicros + platform.reservedMicros + hold.maxCostMicros > budgetMicros) {
    return { ok: false, limit: 'platform' };
  }
  await tx
    .update(aiSpend)
    .set({ reservedMicros: sql`${aiSpend.reservedMicros} + ${hold.maxCostMicros}` })
    .where(eq(aiSpend.month, platform.month));
  const [row] = await tx
    .insert(aiSpendHolds)
    .values({
      ...hold,
      month: platform.month,
      expiresAt: sql`now() + make_interval(secs => ${holdMs / 1000})`,
    })
    .returning({ id: aiSpendHolds.id });
  if (!row) throw new Error('hold insert returned no row');
  return { ok: true, holdId: row.id };
}

/** What an organisation has spent in a month, with what its running calls have set aside. */
async function organizationAiSpend(
  tx: DbExecutor,
  organizationId: string,
  month: string,
): Promise<bigint> {
  // One statement: a call settled meanwhile is either still held or already spent, never neither.
  const { rows } = await tx.execute<{ total: string }>(sql`
    select (
      coalesce((select ${usageCounters.aiCostMicros} from ${usageCounters}
                 where ${usageCounters.organizationId} = ${organizationId}
                   and ${usageCounters.period} = ${month}), 0)
      + coalesce((select sum(${aiSpendHolds.maxCostMicros}) from ${aiSpendHolds}
                   where ${aiSpendHolds.organizationId} = ${organizationId}
                     and ${aiSpendHolds.month} = ${month}), 0)
    )::text as total`);
  return BigInt(rows[0]?.total ?? 0);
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
