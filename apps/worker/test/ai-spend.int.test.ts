import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  BudgetedTransport,
  highestCostMicros,
  type LlmRequest,
  type LlmTransport,
  MOCK_USAGE,
  MockTransport,
  StructuredLlmClient,
} from '@radd/ai';
import { detectIntegrationRuntime, startPostgres, type StartedService } from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import { createOrganization, createTestDatabase, type TestDatabase } from '@radd/db/testing';

import { AiSpendLedger } from '../src/ai/ai-spend-ledger';

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/node', () => ({ captureException }));

const runtime = await detectIntegrationRuntime(['postgres']);

const Answer = z.object({ dishes: z.number() });
/** What `MOCK_USAGE` costs on the model below. */
const MOCK_COST = 3_000;
const MICROS = 1_000_000;

describe.skipIf(!runtime.ready)('the AI spending limit (P6-T01.b, ADR-075)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: DbHandle;
  let org: string;
  let month: string;

  const request = (change: Partial<LlmRequest> = {}): LlmRequest => ({
    organizationId: org,
    feature: 'import.read',
    model: 'claude-sonnet-5-6',
    effort: 'medium',
    maxOutputTokens: 16_000,
    timeoutMs: 120_000,
    system: 'Copy the menu.',
    content: [{ type: 'text', text: 'page 1' }],
    ...change,
  });
  const good = () => new MockTransport({ 'import.read': () => ({ data: { dishes: 3 } }) });
  // One organisation's part is out of the way, except in its own tests.
  const clientOn = (transport: LlmTransport, platformUsd = 20, organizationUsd = 1_000) =>
    new StructuredLlmClient(
      new BudgetedTransport(transport, new AiSpendLedger(worker, { platformUsd, organizationUsd })),
    );
  const ask = (transport: LlmTransport, budgetUsd?: number, change?: Partial<LlmRequest>) =>
    clientOn(transport, budgetUsd).createStructured(request(change), Answer);
  const askWithin = (organizationUsd: number, transport: LlmTransport, organizationId = org) =>
    clientOn(transport, 20, organizationUsd).createStructured(request({ organizationId }), Answer);

  const books = async (of = month) => {
    const { rows } = await admin.pool.query<{ reserved: number; spent: number }>(
      `select reserved_micros::int as reserved, spent_micros::int as spent
         from ai_spend where month = $1`,
      [of],
    );
    return rows[0];
  };
  const holds = async () => {
    const { rows } = await admin.pool.query<{ n: number }>(
      'select count(*)::int as n from ai_spend_holds',
    );
    return rows[0]?.n;
  };
  const usageOf = async (organizationId: string, period = month) => {
    const { rows } = await admin.pool.query<{ cost: number }>(
      `select ai_cost_micros::int as cost from usage_counters
        where organization_id = $1 and period = $2`,
      [organizationId, period],
    );
    return rows[0]?.cost;
  };
  const spend = (micros: number, of = month) =>
    admin.pool.query('insert into ai_spend (month, spent_micros) values ($1, $2)', [of, micros]);
  /** What a worker leaves behind when it dies during a call. */
  const leaveHold = async (options: {
    micros: number;
    expiresIn: string;
    month?: string;
    organizationId?: string;
  }) => {
    const of = options.month ?? month;
    await admin.pool.query(
      `insert into ai_spend (month, reserved_micros) values ($1, $2)
       on conflict (month) do update set reserved_micros = ai_spend.reserved_micros + $2`,
      [of, options.micros],
    );
    await admin.pool.query(
      `insert into ai_spend_holds
         (id, organization_id, month, feature, model, max_cost_micros, expires_at)
       values (gen_random_uuid(), $1, $2, 'import.read', 'claude-sonnet-5-6', $3,
               now() + $4::interval)`,
      [options.organizationId ?? org, of, options.micros, options.expiresIn],
    );
  };

  beforeAll(async () => {
    Logger.overrideLogger(false);
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 2 });
    worker = createDb({ url: database.urls.worker, max: 20 });
    const { rows } = await admin.pool.query<{ month: string }>(
      `select to_char(now() at time zone 'utc', 'YYYY-MM') as month`,
    );
    month = rows[0]!.month;
  });

  beforeEach(async () => {
    captureException.mockClear();
    await admin.pool.query('delete from ai_spend_holds');
    await admin.pool.query('delete from ai_spend');
    await admin.pool.query('delete from feature_flags');
    org = (await createOrganization(admin.db)).id;
  });

  afterAll(async () => {
    await Promise.all([admin.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('counts what a call cost, for the month and for the organisation', async () => {
    const other = (await createOrganization(admin.db)).id;
    await ask(good());
    await ask(good());
    await ask(good(), 20, { organizationId: other });
    expect(await books()).toEqual({ reserved: 0, spent: 3 * MOCK_COST });
    expect(await usageOf(org)).toBe(2 * MOCK_COST);
    expect(await usageOf(other)).toBe(MOCK_COST);
    expect(await holds()).toBe(0);
  });

  it('holds the highest cost while a call runs', async () => {
    let during: Awaited<ReturnType<typeof books>>;
    const transport = new MockTransport({
      'import.read': async () => {
        during = await books();
        return { data: { dishes: 3 } };
      },
    });
    await ask(transport);
    const highest = highestCostMicros(request(), transport.calls[0]!.schema);
    expect(during).toEqual({ reserved: Number(highest), spent: 0 });
  });

  it.each([
    { whose: 'the month’s limit', platformUsd: 1, organizationUsd: 1_000, reason: 'limit_reached' },
    {
      whose: 'their organisation’s part of it',
      platformUsd: 20,
      organizationUsd: 1,
      reason: 'organization_limit_reached',
    },
  ])('never lets twenty calls at once pass $whose', async (limit) => {
    const highest = Number(highestCostMicros(request(), {}));
    // One dollar covers fewer than twenty of them at their highest cost.
    const fits = Math.floor(MICROS / highest);
    expect(fits).toBeLessThan(20);

    // Every call that got through stays open until all twenty were answered or refused.
    let open = 0;
    let refused = 0;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const settledAll = () => {
      if (open + refused === 20) release();
    };
    let reservedAtWorst = 0;
    const transport = new MockTransport({
      'import.read': async (sent) => {
        open += 1;
        settledAll();
        await released;
        reservedAtWorst = Math.max(reservedAtWorst, (await books())?.reserved ?? 0);
        // The dearest answer there can be.
        return {
          data: { dishes: 3 },
          usage: { ...MOCK_USAGE, outputTokens: sent.maxOutputTokens },
        };
      },
    });
    const client = clientOn(transport, limit.platformUsd, limit.organizationUsd);
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        client.createStructured(request(), Answer).then(
          () => 'answered',
          (error: unknown) => {
            refused += 1;
            settledAll();
            return (error as { reason?: string }).reason;
          },
        ),
      ),
    );
    const answered = results.filter((result) => result === 'answered').length;
    expect(answered).toBeGreaterThan(0);
    expect(answered).toBeLessThanOrEqual(fits);
    expect(results.filter((result) => result === limit.reason)).toHaveLength(20 - answered);
    expect(transport.calls).toHaveLength(answered);
    expect(reservedAtWorst).toBeLessThanOrEqual(MICROS);
    const after = await books();
    expect(after?.reserved).toBe(0);
    expect(after?.spent).toBe(answered * 162_000);
    expect(after?.spent).toBeLessThanOrEqual(MICROS);
  });

  it('stops at the limit and starts again with the next month', async () => {
    await spend(20 * MICROS - 1);
    const refusedAt = good();
    await expect(ask(refusedAt)).rejects.toMatchObject({
      code: 'AI_DISABLED',
      reason: 'limit_reached',
    });
    expect(refusedAt.calls).toHaveLength(0);
    expect(await books()).toEqual({ reserved: 0, spent: 20 * MICROS - 1 });

    // The same amount in an earlier month is history.
    await admin.pool.query(`update ai_spend set month = '2026-01'`);
    await expect(ask(good())).resolves.toMatchObject({ data: { dishes: 3 } });
    expect(await books('2026-01')).toEqual({ reserved: 0, spent: 20 * MICROS - 1 });
  });

  it('frees the hold of a call whose worker died, and counts it as spent in full', async () => {
    await leaveHold({ micros: 19_900_000, expiresIn: '-1 second' });
    await leaveHold({ micros: 700, expiresIn: '-1 day', month: '2026-01' });
    // Spent, not held: with a higher limit the calls go on.
    await expect(ask(good())).rejects.toMatchObject({ reason: 'limit_reached' });
    expect(await books()).toEqual({ reserved: 0, spent: 19_900_000 });
    expect(await holds()).toBe(0);
    await ask(good(), 21);
    expect(await books()).toEqual({ reserved: 0, spent: 19_900_000 + MOCK_COST });
    // Each in the month it was made in.
    expect(await books('2026-01')).toEqual({ reserved: 0, spent: 700 });
    expect(await usageOf(org, '2026-01')).toBe(700);
  });

  describe("one organisation's part of the limit", () => {
    const used = (micros: number, period = month) =>
      admin.pool.query(
        `insert into usage_counters (organization_id, period, ai_cost_micros) values ($1, $2, $3)`,
        [org, period, micros],
      );
    const reached = { code: 'AI_DISABLED', reason: 'organization_limit_reached' };

    it('stops that organisation alone, before anything is sent or set aside', async () => {
      const other = (await createOrganization(admin.db)).id;
      await spend(5 * MICROS - 1);
      await used(5 * MICROS - 1);
      const refused = good();
      await expect(askWithin(5, refused)).rejects.toMatchObject(reached);
      expect(refused.calls).toHaveLength(0);
      expect(await books()).toEqual({ reserved: 0, spent: 5 * MICROS - 1 });
      expect(await holds()).toBe(0);

      await expect(askWithin(5, good(), other)).resolves.toMatchObject({ data: { dishes: 3 } });
      expect(await usageOf(other)).toBe(MOCK_COST);
    });

    it('starts again with the next month', async () => {
      await used(5 * MICROS, '2026-01');
      await expect(askWithin(5, good())).resolves.toBeDefined();
    });

    it('counts its own running calls, and nobody else’s', async () => {
      const other = (await createOrganization(admin.db)).id;
      await leaveHold({ micros: 4_990_000, expiresIn: '1 minute', organizationId: other });
      await expect(askWithin(5, good())).resolves.toBeDefined();
      await expect(askWithin(5, good(), other)).rejects.toMatchObject(reached);
    });

    it('counts in full a call whose worker died', async () => {
      await leaveHold({ micros: 4_990_000, expiresIn: '-1 second' });
      await expect(askWithin(5, good())).rejects.toMatchObject(reached);
      expect(await usageOf(org)).toBe(4_990_000);
    });

    it('does not widen the limit for all', async () => {
      await spend(20 * MICROS - 1);
      await expect(askWithin(5, good())).rejects.toMatchObject({ reason: 'limit_reached' });
    });
  });

  it('leaves the hold of a call that is still running alone', async () => {
    await leaveHold({ micros: 19_900_000, expiresIn: '1 minute' });
    await expect(ask(good())).rejects.toMatchObject({ reason: 'limit_reached' });
    expect(await books()).toEqual({ reserved: 19_900_000, spent: 0 });
  });

  it('counts a call once, however often it is settled', async () => {
    const ledger = new AiSpendLedger(worker, { platformUsd: 20, organizationUsd: 5 });
    const hold = await ledger.reserve({
      organizationId: org,
      feature: 'translate',
      model: 'claude-sonnet-5-6',
      maxCostMicros: 500n,
      timeoutMs: 1_000,
    });
    if (!hold.ok) throw new Error(hold.reason);
    await Promise.all([1n, 1n, 1n].map((cost) => ledger.settle(org, hold.holdId, cost)));
    await ledger.settle(org, hold.holdId, null);
    expect(await books()).toEqual({ reserved: 0, spent: 1 });
  });

  it('counts the whole hold when a call may have been billed and nobody knows', async () => {
    const transport = new MockTransport({ 'import.read': () => ({ fail: 'timeout' }) });
    await expect(ask(transport)).rejects.toMatchObject({ failure: 'timeout' });
    const highest = Number(highestCostMicros(request(), transport.calls[0]!.schema));
    expect(await books()).toEqual({ reserved: 0, spent: highest });
  });

  it("obeys an organisation's own switch, which wins over the one for all", async () => {
    const flag = (organizationId: string | null, enabled: boolean) =>
      admin.pool.query(
        `insert into feature_flags (id, key, organization_id, enabled)
         values (gen_random_uuid(), 'ai', $1, $2)`,
        [organizationId, enabled],
      );
    const other = (await createOrganization(admin.db)).id;
    await flag(org, false);
    const off = good();
    await expect(ask(off)).rejects.toMatchObject({ reason: 'organization_off' });
    expect(off.calls).toHaveLength(0);
    await expect(ask(good(), 20, { organizationId: other })).resolves.toBeDefined();

    await flag(null, false);
    await expect(ask(good(), 20, { organizationId: other })).rejects.toMatchObject({
      reason: 'organization_off',
    });
    await admin.pool.query(`update feature_flags set enabled = true where organization_id = $1`, [
      org,
    ]);
    await expect(ask(good())).resolves.toBeDefined();
  });

  it('sends nothing when the spending cannot be read, and reports it', async () => {
    const owner = createDb({ url: database.urls.superuser, max: 1 });
    try {
      await owner.pool.query('revoke select, insert, update on ai_spend from app_worker');
      const transport = good();
      await expect(ask(transport)).rejects.toMatchObject({
        reason: 'spend_unknown',
        temporary: true,
      });
      expect(transport.calls).toHaveLength(0);
      expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
        tags: { aiSpend: 'reserve' },
      });
    } finally {
      await owner.pool.query('grant select, insert, update on ai_spend to app_worker');
      await owner.close();
    }
  });
});
