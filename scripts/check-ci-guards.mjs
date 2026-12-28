#!/usr/bin/env node
// Three rules about CI that nothing else would notice being broken.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// 1. Real Anthropic calls cost money and must only happen in the dedicated eval workflow
// (TESTING §3). Fails if any other workflow mentions ANTHROPIC_API_KEY.
const dir = new URL('../.github/workflows/', import.meta.url).pathname;
const offenders = readdirSync(dir)
  .filter((file) => /\.ya?ml$/.test(file) && !/^eval/.test(file))
  .filter((file) => readFileSync(join(dir, file), 'utf8').includes('ANTHROPIC_API_KEY'));

if (offenders.length > 0) {
  console.error(
    `ANTHROPIC_API_KEY may only be used in eval*.yml workflows; found in: ${offenders.join(', ')}`,
  );
  process.exit(1);
}
console.log('CI guard: ANTHROPIC_API_KEY is confined to eval workflows');

// 2. A paid run is started by a person, each time (ADR-081). Fails if an eval workflow can start in
// any other way than by hand, or if another workflow runs one or passes every secret on.
const workflows = readdirSync(dir)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8').replace(/^\s*#.*$/gm, '') }));
const startsByItself = workflows
  .filter(({ file }) => /^eval/.test(file))
  .filter(({ text }) => {
    // The lines under "on:" up to the next key at the start of a line.
    const [, triggers] =
      /^(?:on|"on"|'on'):[ \t]*\r?\n((?:[ \t]+.*\r?\n|\r?\n)+)/m.exec(text) ?? [];
    const names = [...(triggers ?? '').matchAll(/^ {2}(\S+?):?[ \t]*$/gm)].map(([, name]) => name);
    const others = (triggers ?? '').match(/^ {2}\S/gm) ?? [];
    return names.length !== 1 || others.length !== 1 || names[0] !== 'workflow_dispatch';
  });
const startsAnother = workflows
  .filter(({ file }) => !/^eval/.test(file))
  .filter(({ text }) => /eval[-:]import|workflows\/eval|secrets:\s*inherit/.test(text));
if (startsByItself.length > 0 || startsAnother.length > 0) {
  const names = [...startsByItself, ...startsAnother].map(({ file }) => file);
  console.error(
    `A paid AI run may only be started by hand (workflow_dispatch): ${names.join(', ')}`,
  );
  process.exit(1);
}
console.log('CI guard: paid AI runs are only started by hand');

// 3. The browser tests run in two halves chosen by file name (ci.yml, e2e-smoke). Fails if a spec
// file belongs to no half, since its tests would silently stop running, or to both.
const halves = [
  ...readFileSync(join(dir, 'ci.yml'), 'utf8').matchAll(/^\s+specs: (e2e\/\S+)$/gm),
].map((match) => new RegExp(match[1]));
const misplaced = readdirSync(new URL('../e2e/', import.meta.url).pathname)
  .filter((file) => file.endsWith('.spec.ts'))
  .filter((file) => halves.filter((half) => half.test(`e2e/${file}`)).length !== 1);

if (halves.length === 0 || misplaced.length > 0) {
  console.error(
    `Every e2e/*.spec.ts must be in exactly one half of the e2e-smoke job (ci.yml, "specs"); ` +
      `${String(halves.length)} halves found, misplaced: ${misplaced.join(', ') || 'none'}`,
  );
  process.exit(1);
}
console.log(`CI guard: every browser spec is in one of the ${String(halves.length)} smoke halves`);
