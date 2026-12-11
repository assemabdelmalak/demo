import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import sharp from 'sharp';

import { processImage } from './process-image';

/**
 * The demo restaurant's two dish photos (SEED_DATA "Add at least 2 dish photos"; owner decision:
 * generated placeholders). Drawn here rather than downloaded, so they carry no licence and no
 * camera metadata, then prepared by the worker's own `processImage`, so the seed shows exactly
 * what an upload would. The output is committed in `infra/seed-assets/` and read by the seed.
 */

/** 4:3, the dish photo frame (UX §5), and wider than the largest variant. */
const WIDTH = 1600;
const HEIGHT = 1200;

/** Seeded dishes that get a photo, by their key in `packages/db/src/seed/data.ts`. */
export const SEED_PHOTO_DISHES = ['hummus', 'knefeh'] as const;
export type SeedPhotoDish = (typeof SEED_PHOTO_DISHES)[number];

const table = `
  <radialGradient id="table" cx="50%" cy="35%" r="85%">
    <stop offset="0" stop-color="#b98a60"/><stop offset="1" stop-color="#5f3f28"/>
  </radialGradient>`;

const grain = Array.from({ length: 14 }, (_, index) => {
  const y = 40 + index * 85;
  return `<path d="M0 ${String(y)} C 400 ${String(y - 30)}, 1100 ${String(y + 40)}, 1600 ${String(y - 10)}"
    stroke="#4a301e" stroke-opacity="0.18" stroke-width="6" fill="none"/>`;
}).join('');

/** Small round things scattered on a ring, placed by a fixed rule so the drawing never changes. */
function scatter(
  count: number,
  radius: (index: number) => number,
  draw: (x: number, y: number, index: number) => string,
): string {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * 2.399963; // the golden angle, for an even, natural-looking spread
    const r = radius(index);
    return draw(800 + Math.cos(angle) * r, 600 + Math.sin(angle) * r, index);
  }).join('');
}

const DRAWINGS: Record<SeedPhotoDish, string> = {
  // A plate of hummus: a swirl, olive oil, paprika, chickpeas and parsley.
  hummus: `
    <defs>${table}
      <radialGradient id="plate" cx="45%" cy="40%" r="60%">
        <stop offset="0" stop-color="#fbf8f2"/><stop offset="1" stop-color="#dcd5c8"/>
      </radialGradient>
      <radialGradient id="dip" cx="45%" cy="40%" r="60%">
        <stop offset="0" stop-color="#f0dcb2"/><stop offset="1" stop-color="#cfa970"/>
      </radialGradient>
    </defs>
    <rect width="${String(WIDTH)}" height="${String(HEIGHT)}" fill="url(#table)"/>${grain}
    <circle cx="830" cy="640" r="470" fill="#20140c" fill-opacity="0.35"/>
    <circle cx="800" cy="600" r="465" fill="url(#plate)"/>
    <circle cx="800" cy="600" r="340" fill="url(#dip)"/>
    <path d="M800 600 m-40 0 a40 40 0 1 1 80 0 a80 80 0 1 1 -160 0 a120 120 0 1 1 240 0
      a160 160 0 1 1 -320 0 a200 200 0 1 1 400 0" stroke="#b8925c" stroke-width="22"
      stroke-opacity="0.55" fill="none"/>
    <ellipse cx="760" cy="560" rx="120" ry="70" fill="#c9a41f" fill-opacity="0.55"/>
    <ellipse cx="880" cy="650" rx="70" ry="45" fill="#c9a41f" fill-opacity="0.5"/>
    ${scatter(
      9,
      (index) => 60 + index * 22,
      (x, y) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="26" fill="#e6c88f" stroke="#b9925a" stroke-width="5"/>`,
    )}
    ${scatter(
      40,
      (index) => 40 + (index % 10) * 28,
      (x, y) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="#b3402a" fill-opacity="0.85"/>`,
    )}
    ${scatter(
      12,
      (index) => 90 + (index % 6) * 40,
      (x, y, index) =>
        `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="16" ry="8" transform="rotate(${String(index * 37)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="#4f7a3a"/>`,
    )}`,
  // A round tray of knefeh: orange top, pistachio crumbs, a copper rim.
  knefeh: `
    <defs>${table}
      <radialGradient id="tray" cx="45%" cy="40%" r="60%">
        <stop offset="0" stop-color="#d99559"/><stop offset="1" stop-color="#8a4f24"/>
      </radialGradient>
      <radialGradient id="top" cx="45%" cy="40%" r="60%">
        <stop offset="0" stop-color="#f2a04a"/><stop offset="1" stop-color="#c96a1e"/>
      </radialGradient>
    </defs>
    <rect width="${String(WIDTH)}" height="${String(HEIGHT)}" fill="url(#table)"/>${grain}
    <circle cx="830" cy="640" r="480" fill="#20140c" fill-opacity="0.35"/>
    <circle cx="800" cy="600" r="475" fill="url(#tray)"/>
    <circle cx="800" cy="600" r="420" fill="url(#top)"/>
    ${scatter(
      160,
      (index) => 20 + (index % 40) * 10,
      (x, y, index) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${String(4 + (index % 3) * 2)}" fill="#b4541a" fill-opacity="0.45"/>`,
    )}
    ${scatter(
      70,
      (index) => 30 + (index % 14) * 26,
      (x, y, index) =>
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="14" height="9" rx="3" transform="rotate(${String(index * 53)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="#86b04f"/>`,
    )}
    <path d="M800 600 L1220 600 A420 420 0 0 1 1097 897 Z" fill="none" stroke="#a65a1c"
      stroke-width="8" stroke-opacity="0.6"/>`,
};

/** The photo as a camera would send it: a JPEG, with no metadata at all. */
export function drawSeedPhoto(dish: SeedPhotoDish): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(WIDTH)}" height="${String(HEIGHT)}">${DRAWINGS[dish]}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
}

/** What the seed reads from `infra/seed-assets/manifest.json`; files sit beside it. */
export interface SeedPhotoManifest {
  note: string;
  photos: {
    dish: SeedPhotoDish;
    /** The original, at `{dish}/original.jpg`. */
    filename: string;
    mime: 'image/jpeg';
    bytes: number;
    width: number;
    height: number;
    thumbhash: string;
    /** Each at `{dish}/{width}.{format}`. */
    variants: { format: 'avif' | 'webp'; width: number; height: number; bytes: number }[];
  }[];
}

/** Draws, prepares and writes both photos and the manifest into `dir`. */
export async function writeSeedPhotos(dir: string): Promise<SeedPhotoManifest> {
  const manifest: SeedPhotoManifest = {
    note: 'Generated by `pnpm --filter @radd/worker seed-photos`; do not edit by hand.',
    photos: [],
  };
  for (const dish of SEED_PHOTO_DISHES) {
    const original = await drawSeedPhoto(dish);
    const processed = await processImage(original, 'image/jpeg');
    await mkdir(join(dir, dish), { recursive: true });
    await writeFile(join(dir, dish, 'original.jpg'), original);
    for (const variant of processed.variants) {
      await writeFile(join(dir, dish, `${String(variant.width)}.${variant.format}`), variant.body);
    }
    manifest.photos.push({
      dish,
      filename: `${dish}.jpg`,
      mime: 'image/jpeg',
      bytes: original.length,
      width: processed.width,
      height: processed.height,
      thumbhash: processed.thumbhash,
      variants: processed.variants.map(({ format, width, height, body }) => ({
        format,
        width,
        height,
        bytes: body.length,
      })),
    });
  }
  await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
