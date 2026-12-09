import { resolve } from 'node:path';

import { writeSeedPhotos } from './images/seed-photos';

/**
 * `pnpm --filter @radd/worker seed-photos`: writes the demo restaurant's dish photos, their
 * prepared sizes and `manifest.json` into `infra/seed-assets/` (or the folder given). Run it only
 * to change the photos, then commit the folder; the seed itself never draws anything.
 */
async function main(): Promise<void> {
  const dir = resolve(process.argv[2] ?? '../../infra/seed-assets');
  const manifest = await writeSeedPhotos(dir);
  for (const photo of manifest.photos) {
    const sizes = photo.variants.map((v) => `${String(v.width)}.${v.format} ${String(v.bytes)} B`);
    process.stdout.write(`${photo.dish}: ${String(photo.bytes)} B original; ${sizes.join(', ')}\n`);
  }
  process.stdout.write(`Written to ${dir}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
