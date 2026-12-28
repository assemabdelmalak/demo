#!/usr/bin/env node
// How well do menus get read? (P6-T06, ADR-081)
//
//   pnpm eval:import              the 10 samples with a simulated reader: free, no key, no network
//   pnpm eval:import --live       the real service: COSTS MONEY, at most EVAL_BUDGET_USD
//
//   --only two-columns,chalkboard   some of the samples
//   --no-compare                    only the way the import reads, not the other two
//   --menus <folder>                menus from outside the repository (photos of real menus): a
//                                   folder with one folder for each, holding menu.json and its pages
//   --answers <file>                with --live: keep the answers there and use the ones already in it,
//                                   so that the same question is never paid for twice; without --live:
//                                   judge the ones in it again, free
//
// Exit code: 0 when every bar is met, 1 when one is missed or the run ended early.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const fromWorker = createRequire(join(root, 'apps/worker/package.json'));
const evals = await import(join(root, 'packages/ai/dist/evals/index.js'));
const { csvParts, decodeCsv } = fromWorker('@radd/shared');
const { processMenuPage } = fromWorker('./dist/images/menu-page.js');

const { values: args } = parseArgs({
  // `pnpm eval:import -- --live` passes the two dashes on.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    live: { type: 'boolean', default: false },
    only: { type: 'string', default: '' },
    'no-compare': { type: 'boolean', default: false },
    menus: { type: 'string' },
    answers: { type: 'string' },
  },
});

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** A page as the import would send it: a photo through the worker's own preparation. */
async function inputOf(folder, { file, part }) {
  const bytes = readFileSync(join(folder, file));
  const mime = MIME[extname(file).toLowerCase()];
  if (mime) return { kind: 'photo', jpeg: (await processMenuPage(bytes, mime)).body };
  const csv = csvParts(decodeCsv(bytes))?.[part];
  if (csv === undefined) throw new Error(`${file} has no part ${part}`);
  return { kind: 'table', csv };
}

async function loadMenus(folder, wanted) {
  const ids = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();
  const unknown = wanted.filter((id) => !ids.includes(id));
  if (unknown.length > 0) throw new Error(`no such menu: ${unknown.join(', ')}`);
  return Promise.all(
    ids
      .filter((id) => wanted.length === 0 || wanted.includes(id))
      .map(async (id) => {
        const at = join(folder, id);
        const { pages, ...menu } = evals.sampleMenuSchema.parse(
          JSON.parse(readFileSync(join(at, 'menu.json'), 'utf8')),
        );
        const inputs = await Promise.all(pages.map((page) => inputOf(at, page)));
        return { menu, pages: pages.map((right, k) => ({ right, input: inputs[k] })) };
      }),
  );
}

function readIfThere(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

const reader = args.live ? 'live' : args.answers ? 'kept' : 'simulated';
const settings = evals.evalSettingsSchema.parse(process.env);
if (args.live) {
  const refused = evals.refuseLive(process.env);
  if (refused) {
    console.error(`No paid run: ${refused}.`);
    process.exit(1);
  }
}
const folder = args.menus ? resolve(args.menus) : join(root, 'packages/ai/evals/import/menus');
const menus = await loadMenus(folder, args.only.split(',').filter(Boolean));
if (menus.length === 0) throw new Error(`no menus in ${folder}`);
const { answers, budget } = evals.createEvalClient({
  reader,
  env: process.env,
  settings,
  menus,
  kept: args.answers ? readIfThere(args.answers) : undefined,
});
console.log(
  {
    live: `PAID run on the real service, at most $${settings.EVAL_BUDGET_USD}.`,
    kept: 'Judging the kept answers again: free, no AI is called.',
    simulated: 'Simulated run: free, no AI is called.',
  }[reader],
);

let run;
try {
  run = await evals.runImportEval({
    menus,
    ways: evals.waysOf(settings, !args['no-compare']),
    answers,
    onPage: (way, page) =>
      console.log(
        `${way.id}: ${page.menuId} ${page.file} ${page.outcome}, ` +
          `${page.score.counts.pricesRight} of ${page.score.counts.dishes} right`,
      ),
  });
} finally {
  // Whatever happens, answers that were paid for are kept.
  if (args.live && args.answers) {
    mkdirSync(dirname(resolve(args.answers)), { recursive: true });
    writeFileSync(args.answers, await answers.toLines());
  }
}

const date = new Date();
const report = evals.writeReport(run, {
  reader,
  ownSamples: args.menus === undefined,
  menus,
  config: settings,
  date,
  commit: process.env.GITHUB_SHA,
  spentMicros: budget.spentMicros,
  budgetUsd: settings.EVAL_BUDGET_USD,
});
// A real menu's report names its dishes, and this repository is public: it stays with its photos.
const reports = args.menus ? folder : join(root, 'packages/ai/evals/reports');
const stamp = date.toISOString().slice(0, 16).replaceAll(':', '');
const file = join(reports, `import-${stamp}${reader === 'simulated' ? '-simulated' : ''}.md`);
mkdirSync(reports, { recursive: true });
writeFileSync(file, report);
console.log(`\n${report}\nWritten to ${relative(process.cwd(), file)}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, report, { flag: 'a' });
}
process.exitCode = evals.passed(run) ? 0 : 1;
