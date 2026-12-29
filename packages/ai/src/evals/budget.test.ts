import { describe, expect, it } from 'vitest';

import { RunBudget } from './budget.js';

const ask = (maxCostMicros: bigint) => ({
  organizationId: 'org',
  feature: 'import.read' as const,
  model: 'claude-sonnet-5-6',
  maxCostMicros,
  timeoutMs: 1_000,
});

describe('RunBudget (ADR-081)', () => {
  it('sets the highest cost aside and keeps the real one', async () => {
    const budget = new RunBudget(100n);
    const first = await budget.reserve(ask(60n));
    expect(first).toEqual({ ok: true, holdId: '1' });
    await budget.settle('org', '1', 10n);
    expect(budget.spentMicros).toBe(10n);
    expect(await budget.reserve(ask(90n))).toMatchObject({ ok: true });
    expect(await budget.reserve(ask(91n))).toEqual({ ok: false, reason: 'limit_reached' });
  });

  it('counts a call whose cost nobody knows in full', async () => {
    const budget = new RunBudget(100n);
    await budget.reserve(ask(60n));
    await budget.settle('org', '1', null);
    expect(budget.spentMicros).toBe(60n);
  });

  it('waits for what others set aside, and refuses when that was not enough', async () => {
    const budget = new RunBudget(100n);
    await budget.reserve(ask(60n));
    const cheap = budget.reserve(ask(60n));
    await budget.settle('org', '1', 20n);
    expect(await cheap).toEqual({ ok: true, holdId: '2' });
    const late = budget.reserve(ask(60n));
    await budget.settle('org', '2', 60n);
    expect(await late).toEqual({ ok: false, reason: 'limit_reached' });
  });

  it('never passes the budget, whatever comes at once', async () => {
    const budget = new RunBudget(1_000n);
    const calls = Array.from({ length: 50 }, async (_, index) => {
      const held = await budget.reserve(ask(100n));
      if (!held.ok) return false;
      await Promise.resolve();
      await budget.settle('org', held.holdId, BigInt(index % 2 ? 100 : 40));
      return true;
    });
    const sent = (await Promise.all(calls)).filter(Boolean).length;
    expect(sent).toBeGreaterThan(9);
    expect(sent).toBeLessThan(50);
    expect(budget.spentMicros).toBeLessThanOrEqual(1_000n);
  });
});
