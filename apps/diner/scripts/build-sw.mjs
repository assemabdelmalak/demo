#!/usr/bin/env node
// Bundles the service worker (sw/sw.ts, P3-T06, ADR-055) into public/sw.js. Runs after
// `next build`, which has written this build's files under .next/static and its ID in
// .next/BUILD_ID. @serwist/next's plugin hooks into webpack, which Next 16 no longer builds with
// (Turbopack), so the worker is bundled here with esbuild and the list of files written in.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const app = fileURLToPath(new URL('..', import.meta.url));
const staticDir = join(app, '.next', 'static');

function* files(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

/** Scripts, styles, fonts and pictures of this build; never source maps. */
const STATIC_EXTENSIONS = /\.(js|css|woff2|svg|png|webp|avif|ico)$/;
const staticFiles = [...files(staticDir)]
  .filter((path) => STATIC_EXTENSIONS.test(path))
  .map((path) => `/_next/static/${relative(staticDir, path).split(sep).join('/')}`)
  .sort();
const buildId = readFileSync(join(app, '.next', 'BUILD_ID'), 'utf8').trim();

const result = await build({
  entryPoints: [join(app, 'sw', 'sw.ts')],
  outfile: join(app, 'public', 'sw.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  metafile: true,
  define: {
    'process.env.NODE_ENV': '"production"',
    'self.__RADD_STATIC': JSON.stringify(staticFiles),
    'self.__RADD_BUILD': JSON.stringify(buildId),
  },
});

const bytes = Object.values(result.metafile.outputs)[0]?.bytes ?? 0;
process.stdout.write(
  `Service worker: public/sw.js, ${String(Math.round(bytes / 1024))} KB, ${String(staticFiles.length)} static files, build ${buildId}\n`,
);
