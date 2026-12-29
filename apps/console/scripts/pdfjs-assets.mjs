#!/usr/bin/env node
// Copies what PDF.js fetches in the browser into `public/pdfjs/<version>/` (P6-T03.a): its worker, the
// character maps and fonts that a PDF may leave out, and the decoders of scanned pages. Run by `build`
// and `dev`; the folder is not in git, so it is always the installed version's.
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const app = resolve(import.meta.dirname, '..');
const source = dirname(createRequire(join(app, 'package.json')).resolve('pdfjs-dist/package.json'));
const { version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
const all = join(app, 'public/pdfjs');
const target = join(all, version);

rmSync(all, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(join(source, 'legacy/build/pdf.worker.min.mjs'), join(target, 'pdf.worker.min.mjs'));
cpSync(join(source, 'LICENSE'), join(target, 'LICENSE'));
for (const folder of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
  cpSync(join(source, folder), join(target, folder), {
    recursive: true,
    // The engine that runs a PDF's own scripts: we never do.
    filter: (file) => !/quickjs/i.test(file),
  });
}
