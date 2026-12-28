import { describe, expect, it, vi } from 'vitest';

import { NO_USAGE } from '../client/llm-client.js';
import { type MockAnswers, MockTransport } from '../client/mock.js';
import { StructuredLlmClient } from '../client/structured-client.js';
import { BudgetedTransport } from '../cost/budgeted-transport.js';
import { highestCostMicros } from '../cost/prices.js';
import { rightDish, rightPage } from './__fixtures__/right-page.js';
import { RunBudget } from './budget.js';
import { createEvalClient } from './client.js';
import { KeptAnswers } from './kept-answers.js';
import { writeReport } from './report.js';
import {
  type EvalMenu,
  type EvalOptions,
  passed,
  runImportEval,
  waysOf,
} from './run-import-eval.js';
import { type RightPage } from './sample-menu.js';
import { type EvalSettings } from './settings.js';
import { perfectAnswer, simulatedAnswers } from './simulated-reader.js';

const settings: EvalSettings = {
  AI_MODEL_IMPORT: 'claude-sonnet-5-6',
  AI_MODEL_IMPORT_FALLBACK: 'claude-opus-5-6',
  AI_MODEL_IMPORT_CHECK: 'claude-haiku-5-5',
  AI_MODEL_TRANSLATE: 'claude-sonnet-5-6',
  AI_MODEL_ALLERGEN_SUGGEST: 'claude-sonnet-5-6',
  AI_EFFORT_IMPORT: 'medium',
  AI_EFFORT_IMPORT_CHECK: 'low',
  AI_EFFORT_TRANSLATE: 'low',
  AI_EFFORT_ALLERGEN_SUGGEST: 'medium',
  AI_JOB_MAX_OUTPUT_TOKENS: 16_000,
  AI_JOB_TIMEOUT_MS: 120_000,
  EVAL_BUDGET_USD: 5,
};

const NAMES = ['Hummus', 'Fattoush', 'Tabbouleh', 'Labneh', 'Moutabal', 'Falafel'];
const pageOf = (index: number, change: Partial<RightPage> = {}) => ({
  right: rightPage(
    NAMES.map((name, k) => rightDish(name, `${index + k + 3}.50`)),
    { file: `page-${index}.webp`, ...change },
  ),
  input: { kind: 'photo' as const, jpeg: new Uint8Array([index]) },
});
const menu = (id: string, difficulty: 'clean' | 'difficult', pages: EvalMenu['pages']) => ({
  menu: { id, title: id, about: id, difficulty },
  pages,
});
const menus: EvalMenu[] = [
  menu('printed', 'clean', [pageOf(1), pageOf(2), pageOf(3)]),
  menu('chalk', 'difficult', [pageOf(4, { handwritten: true })]),
];
const allPages = menus.flatMap(({ pages }) => pages);

function setUp(change: MockAnswers = {}, budgetMicros = 5_000_000n) {
  const transport = new MockTransport({ ...simulatedAnswers(allPages), ...change });
  const budget = new RunBudget(budgetMicros);
  const answers = new KeptAnswers(
    new StructuredLlmClient(new BudgetedTransport(transport, budget)),
  );
  const wait = vi.fn(() => Promise.resolve());
  const run = (options: Partial<EvalOptions> = {}) =>
    runImportEval({ menus, ways: waysOf(settings, false), answers, wait, ...options });
  const asked = () => transport.calls.map(({ request }) => `${request.feature} ${request.model}`);
  return { transport, budget, answers, wait, run, asked };
}

describe('runImportEval (ADR-081)', () => {
  it('reads every page and passes with a perfect reader', async () => {
    const { run, budget } = setUp();
    const result = await run();
    expect(result).toMatchObject({ pagesInAll: 4, ways: [{ complete: true }] });
    expect(result.stopped).toBeUndefined();
    expect(passed(result)).toBe(true);
    const [standard] = result.ways;
    expect(standard?.pages.map(({ file, reread }) => [file, reread])).toEqual([
      ['page-1.webp', false],
      ['page-2.webp', false],
      ['page-3.webp', false],
      ['page-4.webp', true],
    ]);
    const costs = standard?.pages.reduce((sum, { costMicros }) => sum + costMicros, 0);
    expect(budget.spentMicros).toBe(BigInt(costs ?? 0));
  });

  it('compares with the older model and with one reader, asking only what is new', async () => {
    const { run, asked, budget } = setUp();
    const result = await run({ ways: waysOf(settings, true) });
    expect(result.ways.map(({ way }) => way.id)).toEqual(['standard', 'older-model', 'one-reader']);
    const count = (what: string) => asked().filter((one) => one === what).length;
    expect(count('import.read claude-sonnet-5-6')).toBe(4);
    expect(count('import.read claude-sonnet-5-5')).toBe(4);
    // The second reader and the stronger model gave the same answer to every way.
    expect(count('import.check claude-haiku-5-5')).toBe(4);
    expect(count('import.reread claude-opus-5-6')).toBe(1);
    const shown = result.ways.flatMap(({ pages }) => pages.map(({ costMicros }) => costMicros));
    expect(shown.reduce((sum, one) => sum + one, 0)).toBeGreaterThan(Number(budget.spentMicros));
  });

  it('does not compare a model with itself', () => {
    const older = { ...settings, AI_MODEL_IMPORT: 'claude-sonnet-5-5' };
    expect(waysOf(older, true).map(({ id }) => id)).toEqual(['standard', 'one-reader']);
  });

  it('does not pass with one wrong price that nothing points at on a clean menu', async () => {
    const wrong = structuredClone(perfectAnswer(menus[0]!.pages[0]!.right));
    wrong.categories[0]!.dishes[0]!.prices[0]!.price_text = '$4.80';
    const right = simulatedAnswers(allPages);
    const bothWrong: MockAnswers = {
      'import.read': (request) =>
        pictureOf(request) === 1 ? { data: wrong } : right['import.read']!(request),
      'import.check': (request) =>
        pictureOf(request) === 1
          ? {
              data: {
                dishes: wrong.categories[0]!.dishes.map(({ names, prices }) => ({
                  name: names[0]!.text,
                  prices: prices.map(({ price_text }) => price_text),
                })),
              },
            }
          : right['import.check']!(request),
    };
    const result = await setUp(bothWrong).run();
    expect(passed(result)).toBe(false);
    const report = writeReport(result, context('live'));
    expect(report).toContain('**Not passed: at least one bar is missed.**');
    expect(report).toContain('| Wrong price | printed, page-1.webp | Hummus | $4.50 | 4.80 USD |');
    expect(report).toContain('**nothing points at it**');
  });

  it.each(['account', 'rejected'] as const)(
    'ends with the first page when the service answers "%s"',
    async (fail) => {
      const { run, transport, budget } = setUp({ 'import.read': () => ({ fail }) });
      const result = await run();
      expect(result.stopped).toMatch(/refused/);
      expect(result.ways).toEqual([]);
      expect(passed(result)).toBe(false);
      // The first page's two questions and no more.
      expect(transport.calls).toHaveLength(2);
      expect(budget.spentMicros).toBeLessThan(5_000n);
      expect(writeReport(result, context('live'))).toContain('No result: the run ended before');
    },
  );

  it('stops at its budget, keeps what it paid for and decides nothing', async () => {
    const { run, budget, answers } = setUp({}, 400_000n);
    const result = await run();
    expect(result.stopped).toMatch(/budget/);
    expect(budget.spentMicros).toBeLessThanOrEqual(400_000n);
    expect(result.ways[0]).toMatchObject({ complete: false });
    expect(passed(result)).toBe(false);
    expect(await answers.toLines()).not.toBe('');
  });

  it('tries a page again while the service is busy', async () => {
    const right = simulatedAnswers(allPages);
    let busy = 2;
    const { run, wait } = setUp({
      'import.read': (request) =>
        pictureOf(request) === 2 && busy-- > 0
          ? { fail: 'unavailable' }
          : right['import.read']!(request),
    });
    expect(passed(await run())).toBe(true);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('stops when the money ends before the second reader was asked', async () => {
    const before = setUp();
    await before.run();
    const [first] = before.transport.calls;
    const highest = highestCostMicros(first!.request, first!.schema)!;
    // Room for the first reader alone, whose answer then takes all of it.
    const data = perfectAnswer(menus[0]!.pages[0]!.right);
    const usage = { ...NO_USAGE, outputTokens: Number(highest) / 10 };
    const { run, asked } = setUp({ 'import.read': () => ({ data, usage }) }, highest);
    const result = await run({ menus: [menu('one', 'clean', [pageOf(1)])] });
    expect(asked()).toEqual(['import.read claude-sonnet-5-6']);
    expect(result.stopped).toMatch(/budget/);
    expect(result.ways).toEqual([]);
  });

  it('counts a page that is too slow twice as not found, and goes on', async () => {
    const right = simulatedAnswers(allPages);
    const { run, asked } = setUp({
      'import.read': (request) =>
        pictureOf(request) === 2 ? { fail: 'timeout' } : right['import.read']!(request),
    });
    const result = await run();
    expect(result.stopped).toBeUndefined();
    expect(result.ways[0]?.pages[1]).toMatchObject({ outcome: 'failed', failure: 'timeout' });
    expect(asked().filter((one) => one.startsWith('import.read'))).toHaveLength(5);
  });

  it('gives no verdict on reading when the service never answers', async () => {
    const { run } = setUp({ 'import.read': () => ({ fail: 'unavailable' }) });
    const result = await run();
    expect(result.stopped).toMatch(/did not answer/);
    expect(result.ways).toEqual([]);
  });

  it('counts a page no model gives a usable answer for as not found', async () => {
    const right = simulatedAnswers(allPages);
    const refuse: MockAnswers = {
      'import.read': (request) =>
        pictureOf(request) === 3 ? { fail: 'refusal' } : right['import.read']!(request),
      'import.reread': (request) =>
        pictureOf(request) === 3 ? { fail: 'refusal' } : right['import.reread']!(request),
    };
    const result = await setUp(refuse).run();
    expect(result.ways[0]?.pages[2]).toMatchObject({ outcome: 'failed', failure: 'refusal' });
    expect(passed(result)).toBe(false);
    expect(writeReport(result, context('live'))).toContain('- printed, page-3.webp: refusal');
  });
});

describe('createEvalClient (ADR-081)', () => {
  const client = (reader: 'simulated' | 'live' | 'kept', env = {}, kept?: string) =>
    createEvalClient({ reader, env, settings, menus, kept });

  it('needs no key for the simulated reader, whatever is set', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { answers } = client('simulated', { ANTHROPIC_API_KEY: 'a-key' });
    expect(passed(await runImportEval({ menus, ways: waysOf(settings, true), answers }))).toBe(
      true,
    );
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });

  it('makes no client for a paid run that nobody started by hand', () => {
    const env = { ANTHROPIC_API_KEY: 'a-key', GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push' };
    expect(() => client('live', env)).toThrow(/No paid run/);
    expect(() => client('live', {})).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('judges kept answers again for free, and stops at a question nobody asked before', async () => {
    const first = client('simulated');
    const ways = waysOf(settings, false);
    await runImportEval({ menus, ways, answers: first.answers });
    const again = client('kept', {}, await first.answers.toLines());
    const result = await runImportEval({ menus, ways, answers: again.answers });
    expect(passed(result)).toBe(true);
    expect(again.budget.spentMicros).toBe(0n);

    const nothing = await runImportEval({ menus, ways, answers: client('kept').answers });
    expect(nothing.stopped).toMatch(/AI is off/);
  });
});

describe('writeReport (ADR-081)', () => {
  it('says first that a simulated run measured no AI', async () => {
    const report = writeReport(await setUp().run(), context('simulated'));
    expect(report.split('\n')[2]).toMatch(/^\*\*Simulated run: .*No AI read anything/);
    expect(report).toContain('| Dishes found | at least 95% | 100.0% (24 of 24) | met |');
    expect(report).toContain('would cost about $1.23');
  });

  it('warns that made-up samples flatter, and not about real ones', async () => {
    const run = await setUp().run();
    expect(writeReport(run, context('live'))).toContain('a handwriting font is not handwriting');
    expect(writeReport(run, { ...context('live'), ownSamples: false })).not.toContain('made up');
  });
});

function context(reader: 'simulated' | 'live' | 'kept') {
  return {
    reader,
    ownSamples: true,
    menus,
    config: settings,
    date: new Date('2026-12-28T20:00:00Z'),
    spentMicros: 1_230_000n,
    budgetUsd: 5,
  };
}

/** The pictures of these tests are one byte: their page's number. */
function pictureOf({ content }: { content: readonly { type: string }[] }): number | undefined {
  const [picture] = content;
  return picture?.type === 'image' ? (picture as { data?: Uint8Array }).data?.[0] : undefined;
}
