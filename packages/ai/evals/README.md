# Accuracy tests for reading menus

How well does AI read a menu? (P6-T06, ADR-081.) Ten made-up menus with their right answers, and a
runner that has them read, compares, and writes a report.

| Command | What it does | Cost |
|---|---|---|
| `pnpm eval:import` | a simulated reader that makes no mistake: shows that our own code and these tests work | free |
| `pnpm eval:import --live --answers eval-answers.jsonl` | the real service, with `ANTHROPIC_API_KEY` from `.env` | about $3.60, never over `EVAL_BUDGET_USD` ($5) |
| `pnpm eval:import --answers eval-answers.jsonl` | judges the answers of that run again, after a rule changed | free |
| GitHub: Actions, **Import accuracy**, **Run workflow** | the first or the second, on GitHub | free, or as above |

Nothing starts a paid run by itself: it takes the word `--live`; on GitHub the runner refuses every
start but one by hand; and `scripts/check-ci-guards.mjs` fails CI when an eval workflow gets another
trigger or another workflow runs one.

- `import/menus/<name>/menu.json`: the right answers (`sampleMenuSchema`), with the pages beside it.
- `import/drawn.json`: which answers the pictures were drawn from. After changing a `menu.json`, draw it
  again with `scripts/draw-eval-menus.mjs` and look at the picture; a test fails otherwise.
- `reports/`: the report of every paid run, committed. Reports of simulated runs are not kept.
- The code is in `packages/ai/src/evals/`, the command in `scripts/eval-import.mjs`.

**This repository is public. A real restaurant's menu, or a photo of one, never goes in here.** Put them in
a folder outside it, one folder a menu with its own `menu.json`, and run with `--menus <folder>`; the report
is then written there too.
