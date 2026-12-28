import { AiDisabledError } from '../client/llm-client.js';
import { type AiRouteConfig } from '../client/routes.js';
import {
  type MenuPageInput,
  type PageCall,
  type PageReading,
  readMenuPage,
} from '../import/read-menu-page.js';
import { type Difficulty, measure } from './bars.js';
import { type KeptAnswers } from './kept-answers.js';
import { type RightPage, type SampleMenu } from './sample-menu.js';
import { addCounts, type PageScore, scorePage } from './score.js';

/** One way of reading, to lay beside the others. */
export interface Way {
  id: 'standard' | 'older-model' | 'one-reader';
  title: string;
  config: AiRouteConfig;
  secondReader: boolean;
}

/** What Sonnet 5.6 is compared with before the choice is final (the Phase 6 plan). */
export const OLDER_MODEL = 'claude-sonnet-5-5';

/** The way the worker reads comes first, so that a run that stops early has measured it. */
export function waysOf(config: AiRouteConfig, compare: boolean): Way[] {
  const ways: Way[] = [
    { id: 'standard', title: 'As the import reads', config, secondReader: true },
  ];
  if (!compare) return ways;
  if (config.AI_MODEL_IMPORT !== OLDER_MODEL) {
    ways.push({
      id: 'older-model',
      title: `${OLDER_MODEL} as the first reader`,
      config: { ...config, AI_MODEL_IMPORT: OLDER_MODEL },
      secondReader: true,
    });
  }
  ways.push({ id: 'one-reader', title: 'Without the second reader', config, secondReader: false });
  return ways;
}

export interface EvalMenu {
  menu: Omit<SampleMenu, 'pages'>;
  pages: { right: RightPage; input: MenuPageInput }[];
}

export interface PageResult {
  menuId: string;
  difficulty: Difficulty;
  file: string;
  outcome: 'read' | 'failed';
  /** Why it could not be read. */
  failure?: string;
  /** The second reader did not answer, so nothing was compared. */
  checked: boolean;
  /** Read again by the stronger model. */
  reread: boolean;
  score: PageScore;
  /** By the list prices, also when an answer was shared with another way of reading. */
  costMicros: number;
  ms: number;
}

export interface WayResult {
  way: Way;
  pages: PageResult[];
  /** False when the run stopped before every page was read: its figures decide nothing. */
  complete: boolean;
}

export interface EvalRun {
  ways: WayResult[];
  pagesInAll: number;
  /** Why the run ended early. */
  stopped?: string;
}

export interface EvalOptions {
  menus: readonly EvalMenu[];
  ways: readonly Way[];
  answers: KeptAnswers;
  /** Pages read side by side. */
  atOnce?: number;
  /** Between two tries of a page the service did not answer for. */
  wait?: (ms: number) => Promise<void>;
  onPage?: (way: Way, page: PageResult) => void;
}

/** As patient as the import's own job. */
const WAITS_MS = [10_000, 20_000, 40_000];

const costOf = (calls: readonly PageCall[]) =>
  calls.reduce((sum, { costMicros }) => sum + (costMicros ?? 0), 0);

/** Ends the run: going on would fail the same way on every page, or cost more than was allowed. */
class Stop extends Error {}

function mustStop(reading: PageReading): string | null {
  for (const { failure, reason } of reading.calls) {
    if (failure === 'account') return `the AI service refused the key or the account (${reason})`;
  }
  // Also when only the second reader or the stronger model was not asked: such a page was not read
  // the way that is being measured.
  const off = reading.calls.find(({ failure }) => failure === 'off');
  if (!off) return null;
  return off.reason === 'limit_reached'
    ? 'the budget of this run (EVAL_BUDGET_USD) does not cover another page'
    : `AI is off: ${off.reason}`;
}

/**
 * Reads every page of every sample in each way and scores it. The first page goes alone: when the
 * service does not take the request at all, the run ends there, before anything was spent.
 */
export async function runImportEval(options: EvalOptions): Promise<EvalRun> {
  const { menus, ways, answers, atOnce = 4, onPage } = options;
  const wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const all = menus.flatMap(({ menu, pages }) => pages.map((page) => ({ menu, ...page })));
  const results = ways.map((way): WayResult => ({ way, pages: [], complete: false }));
  let stopped: string | undefined;

  const readOne = async (
    way: Way,
    { menu, right, input }: (typeof all)[number],
    first: boolean,
  ) => {
    for (let attempt = 0; ; attempt += 1) {
      const { llm, ms } = answers.forPage();
      const reading = await readMenuPage({
        llm,
        config: way.config,
        organizationId: 'accuracy-tests',
        page: input,
        secondReader: way.secondReader,
      });
      const stop = mustStop(reading);
      if (stop) throw new Stop(stop);
      const refused = reading.calls.find(({ failure }) => failure === 'rejected');
      if (first && refused) {
        throw new Stop(
          `the AI service refused the request itself (${refused.reason ?? 'unknown'})`,
        );
      }
      const had = (failure: string) => reading.calls.some((call) => call.failure === failure);
      const pause = WAITS_MS[attempt];
      // Answers already given are kept, so another try asks only for what is missing. A page that is
      // too slow twice is a finding about reading; a service that is away is not.
      if (pause !== undefined && (had('unavailable') || (had('timeout') && attempt === 0))) {
        await wait(pause);
        continue;
      }
      if (reading.outcome === 'failed' && reading.failure === 'unavailable') {
        throw new Stop('the AI service did not answer after four tries');
      }
      const page = reading.outcome === 'read' ? reading.page : null;
      const result: PageResult = {
        menuId: menu.id,
        difficulty: menu.difficulty,
        file: right.file,
        outcome: page ? 'read' : 'failed',
        ...(reading.outcome === 'failed' ? { failure: reading.failure } : {}),
        checked: !way.secondReader || ms['import.check'] !== undefined,
        reread: reading.calls.some(({ feature }) => feature === 'import.reread'),
        score: scorePage(
          right,
          page,
          way.secondReader ? {} : { ignoreFlags: ['not_double_checked'] },
        ),
        costMicros: costOf(reading.calls),
        ms: Math.max(ms['import.read'] ?? 0, ms['import.check'] ?? 0) + (ms['import.reread'] ?? 0),
      };
      onPage?.(way, result);
      return result;
    }
  };

  for (const { way, pages } of results) {
    const found: (PageResult | undefined)[] = [];
    let next = 0;
    const worker = async () => {
      while (stopped === undefined && next < all.length) {
        const at = next;
        next += 1;
        const page = all[at];
        if (!page) return;
        try {
          found[at] = await readOne(way, page, at === 0);
        } catch (error) {
          if (!(error instanceof Stop || error instanceof AiDisabledError)) throw error;
          stopped ??= error.message;
        }
        // The first page of all goes alone.
        if (at === 0) return;
      }
    };
    await worker();
    await Promise.all(Array.from({ length: atOnce }, worker));
    pages.push(...found.filter((page) => page !== undefined));
    if (stopped !== undefined) break;
  }
  for (const result of results) result.complete = result.pages.length === all.length;
  return {
    ways: results.filter(({ pages }) => pages.length > 0),
    pagesInAll: all.length,
    ...(stopped === undefined ? {} : { stopped }),
  };
}

export const barsOf = (pages: readonly PageResult[]) => {
  const totalOf = (group: Difficulty) =>
    addCounts(pages.filter((page) => page.difficulty === group).map(({ score }) => score.counts));
  return measure({ clean: totalOf('clean'), difficult: totalOf('difficult') });
};

/** The way the import reads decides; the others are there to compare. */
export function passed({ ways }: EvalRun): boolean {
  const standard = ways.find(({ way }) => way.id === 'standard');
  return standard?.complete === true && barsOf(standard.pages).every(({ met }) => met);
}
