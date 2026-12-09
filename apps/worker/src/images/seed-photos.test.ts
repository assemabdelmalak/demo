import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { drawSeedPhoto, SEED_PHOTO_DISHES, writeSeedPhotos } from './seed-photos';

describe('seed dish photos (P2-T02.c)', () => {
  it('draws each dish as a 1600 × 1200 JPEG with no metadata', async () => {
    for (const dish of SEED_PHOTO_DISHES) {
      const meta = await sharp(await drawSeedPhoto(dish)).metadata();
      expect(meta).toMatchObject({ format: 'jpeg', width: 1600, height: 1200 });
      expect(meta.exif).toBeUndefined();
    }
  });

  it('writes the originals, the prepared sizes and a manifest that describes them', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-photos-'));
    try {
      const manifest = await writeSeedPhotos(dir);
      const written: unknown = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
      expect(written).toEqual(manifest);
      expect(manifest.photos.map((photo) => photo.dish)).toEqual(['hummus', 'knefeh']);
      for (const photo of manifest.photos) {
        expect((await stat(join(dir, photo.dish, 'original.jpg'))).size).toBe(photo.bytes);
        expect(photo.variants).toHaveLength(6);
        for (const variant of photo.variants) {
          const file = join(dir, photo.dish, `${String(variant.width)}.${variant.format}`);
          const meta = await sharp(file).metadata();
          expect(meta).toMatchObject({ width: variant.width, height: variant.height });
          expect((await stat(file)).size).toBe(variant.bytes);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
