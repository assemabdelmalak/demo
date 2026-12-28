import { type AiRouteConfig } from '../client/routes.js';
import { FLAGGED_FOR_NOTHING_WATCH } from './bars.js';
import { type EvalReader } from './client.js';
import {
  barsOf,
  type EvalMenu,
  type EvalRun,
  type PageResult,
  passed,
  type WayResult,
} from './run-import-eval.js';
import { addCounts, type Counts, type Finding } from './score.js';

export interface ReportContext {
  reader: EvalReader;
  /** Our own samples, or menus from outside the repository. */
  ownSamples: boolean;
  menus: readonly EvalMenu[];
  config: AiRouteConfig;
  date: Date;
  commit?: string | undefined;
  /** What this run's own questions cost, each counted once; a guess when they were simulated. */
  spentMicros: bigint;
  budgetUsd: number;
}

/** One digit, cut and never rounded up to a bar that was missed. */
export function percent(part: number, whole: number): string {
  if (whole === 0) return '–';
  const tenths = Math.floor((part * 1_000) / whole);
  return `${Math.floor(tenths / 10)}.${tenths % 10}%`;
}
const share = (part: number, whole: number) => `${percent(part, whole)} (${part} of ${whole})`;

export const dollars = (micros: number | bigint, digits = 2): string =>
  `$${(Number(micros) / 1_000_000).toFixed(digits)}`;
const seconds = (ms: number) => `${(ms / 1_000).toFixed(1)} s`;

const row = (...cells: (string | number)[]) =>
  `| ${cells.map((cell) => String(cell).replaceAll('|', '\\|').replace(/\s+/g, ' ')).join(' | ')} |`;
const table = (head: string[], rows: string[]) => [
  row(...head),
  row(...head.map(() => '---')),
  ...rows,
];

const total = (pages: readonly PageResult[]): Counts =>
  addCounts(pages.map(({ score }) => score.counts));
const middle = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? 0;
const costOf = (pages: readonly PageResult[]) =>
  pages.reduce((sum, { costMicros }) => sum + costMicros, 0);

const KINDS: Record<Finding['kind'], string> = {
  wrong_price: 'Wrong price',
  wrong_option: 'Wrong price of an extra',
  missing: 'Dish not found',
  not_on_menu: 'Not on the menu',
  invented_warning: 'Allergen warning nobody printed',
};

function verdict(run: EvalRun, reader: EvalReader): string {
  if (reader === 'simulated') {
    return passed(run)
      ? '**Simulated run: our own code is ready. No AI read anything, so this says nothing about how well AI reads.**'
      : '**Simulated run: our own code gets something wrong even with a perfect reader. Fix it before paying for a real run.**';
  }
  const standard = run.ways[0];
  if (!standard?.complete) return '**No result: the run ended before every page was read.**';
  return passed(run)
    ? '**Passed: every bar is met.**'
    : '**Not passed: at least one bar is missed.**';
}

function menuRows(menus: readonly EvalMenu[], { pages }: WayResult): string[] {
  return menus.flatMap(({ menu }) => {
    const own = pages.filter(({ menuId }) => menuId === menu.id);
    if (own.length === 0) return [];
    const counts = total(own);
    return row(
      menu.title,
      menu.difficulty,
      `${counts.found} of ${counts.dishes}`,
      `${counts.pricesRight} of ${counts.found}`,
      counts.silent,
      `${counts.inCategory} of ${counts.found}`,
      `${counts.namesRight} of ${counts.names}`,
      counts.options ? `${counts.optionsRight} of ${counts.options}` : '–',
      counts.flaggedForNothing,
    );
  });
}

function wayRow(result: WayResult, simulated: boolean): string {
  const { way, pages, complete } = result;
  const counts = total(pages);
  return row(
    way.title + (complete ? '' : ` (${pages.length} pages only)`),
    percent(counts.found, counts.dishes),
    percent(counts.pricesRight, counts.found),
    counts.silent,
    percent(counts.flaggedForNothing, counts.found),
    dollars(costOf(pages) / pages.length, 3),
    simulated ? '–' : seconds(middle(pages.map(({ ms }) => ms))),
    pages.filter(({ reread }) => reread).length,
  );
}

/** Wrong prices nobody would notice first: they are what the owner has to know about. */
function findingRows(pages: readonly PageResult[]): string[] {
  const order: Finding['kind'][] = Object.keys(KINDS) as Finding['kind'][];
  return pages
    .flatMap(({ menuId, file, score }) =>
      score.findings.map((finding) => ({ ...finding, where: `${menuId}, ${file}` })),
    )
    .sort(
      (a, b) =>
        Number(b.silent) - Number(a.silent) || order.indexOf(a.kind) - order.indexOf(b.kind),
    )
    .map(({ kind, where, dish, printed, read, flags, silent }) =>
      row(
        KINDS[kind],
        where,
        dish,
        printed,
        read || '–',
        silent ? '**nothing points at it**' : flags.join(', ') || '–',
      ),
    );
}

/** The run in Markdown: the answer first, then the figures behind it. */
export function writeReport(run: EvalRun, context: ReportContext): string {
  const { reader, menus, config, date, commit, spentMicros, budgetUsd, ownSamples } = context;
  const standard = run.ways[0];
  const simulated = reader === 'simulated';
  const paid = {
    live: `${dollars(spentMicros)} of at most ${dollars(budgetUsd * 1_000_000)}`,
    kept: 'nothing, the answers of an earlier run were judged again',
    simulated: `nothing, no AI was called; a real run would cost about ${dollars(spentMicros)} by the plan's guess of tokens`,
  }[reader];
  const lines: string[] = [
    `# Reading menus with AI: accuracy, ${date.toISOString().slice(0, 10)}`,
    '',
    verdict(run, reader),
  ];
  if (run.stopped) lines.push('', `The run ended early: ${run.stopped}.`);
  lines.push(
    '',
    ...table(
      ['', ''],
      [
        row(
          'Pages read',
          `${standard?.pages.length ?? 0} of ${run.pagesInAll}, ${menus.length} menus`,
        ),
        row('First reader', `${config.AI_MODEL_IMPORT}, effort ${config.AI_EFFORT_IMPORT}`),
        row(
          'Second reader',
          `${config.AI_MODEL_IMPORT_CHECK}, effort ${config.AI_EFFORT_IMPORT_CHECK}`,
        ),
        row('Difficult pages again', config.AI_MODEL_IMPORT_FALLBACK),
        row('Paid for this run', paid),
        row('Commit', commit ?? 'unknown'),
      ],
    ),
  );
  if (!standard) return `${lines.join('\n')}\n`;

  const counts = total(standard.pages);
  // Handwritten pages are flagged on purpose, so only the clean menus say whether it is too much.
  const clean = total(standard.pages.filter(({ difficulty }) => difficulty === 'clean'));
  const tooMany = clean.flaggedForNothing * 100 > FLAGGED_FOR_NOTHING_WATCH * clean.found;
  lines.push(
    '',
    '## The bars',
    '',
    ...table(
      ['', 'Asked', 'Measured', ''],
      barsOf(standard.pages).map(({ name, asks, part, whole, met }) =>
        row(name, asks, share(part, whole), met ? 'met' : '**missed**'),
      ),
    ),
    '',
    `Right dishes on clean menus that a person is asked to look at anyway: ${share(clean.flaggedForNothing, clean.found)}. ` +
      (tooMany
        ? `**That is over ${FLAGGED_FOR_NOTHING_WATCH}%, so the rules need tuning.**`
        : `Up to ${FLAGGED_FOR_NOTHING_WATCH}% is fine.`),
    `Printed allergen warnings kept: ${counts.warningsKept} of ${counts.warnings}; warnings nobody printed: ${counts.warningsInvented}.`,
    '',
    '## Menu by menu',
    '',
    ...table(
      [
        'Menu',
        '',
        'Dishes found',
        'Prices right',
        'Wrong without a flag',
        'Under the right heading',
        'Names exact',
        'Extras right',
        'Flagged for nothing',
      ],
      menuRows(menus, standard),
    ),
    '',
    '## Ways of reading',
    '',
    ...table(
      [
        '',
        'Dishes found',
        'Prices right',
        'Wrong without a flag',
        'Flagged for nothing',
        'Cost of a page',
        'Time of a page',
        'Read again',
      ],
      run.ways.map((way) => wayRow(way, simulated)),
    ),
    '',
    (!simulated
      ? 'Costs are by list price; time is the middle one of all pages.'
      : "Costs are by list price for the plan's guess of tokens.") +
      ' Answers that two ways share were asked for once.',
    ...(run.ways.some(({ way }) => way.id === 'one-reader')
      ? [
          'Without the second reader the import flags every dish as not double-checked; that flag is left out here, to show what the others catch.',
        ]
      : []),
  );
  const failed = standard.pages.filter(({ outcome }) => outcome === 'failed');
  if (failed.length > 0) {
    lines.push('', '## Pages that could not be read', '');
    lines.push(
      ...failed.map(({ menuId, file, failure }) => `- ${menuId}, ${file}: ${failure ?? ''}`),
    );
  }
  const unchecked = standard.pages.filter(({ checked }) => !checked);
  if (unchecked.length > 0) {
    lines.push('', `Pages the second reader gave no answer for: ${unchecked.length}.`);
  }
  const findings = findingRows(standard.pages);
  lines.push('', '## What went wrong, one by one', '');
  lines.push(
    ...(findings.length > 0
      ? table(['', 'Where', 'Dish', 'Printed', 'Read', 'Flags'], findings)
      : ['Nothing.']),
  );
  if (ownSamples) {
    lines.push(
      '',
      '## What these figures cannot say',
      '',
      'The samples are made up and drawn by a program. They are cleaner than a photo from a real table, and a handwriting font is not handwriting: expect real menus to do worse until photos of real ones were measured.',
    );
  }
  return `${lines.join('\n')}\n`;
}
