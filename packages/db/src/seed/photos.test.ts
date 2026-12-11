import { stat } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { isUuidV7 } from '@radd/shared';
import { MemoryObjectStorage } from '@radd/storage';

import { SEED_DISHES } from './data.js';
import {
  loadSeedPhotos,
  SEED_ASSETS_DIR,
  seedPhotoAssetId,
  seedPhotoKeys,
  seedPhotoRow,
  uploadSeedPhotos,
} from './photos.js';
import { buildTenantRows, SEED_IDS } from './rows.js';

const SECRET = 'a test secret that is long enough to look real';
const ORG = SEED_IDS.organization;

describe('seed dish photos (P2-T02.c)', () => {
  it('commits hummus and knefeh, each with the files its manifest lists', async () => {
    const photos = await loadSeedPhotos();
    expect(photos.map((photo) => photo.dish)).toEqual(['hummus', 'knefeh']);
    const dishes = new Set(SEED_DISHES.map((dish) => dish.key));
    for (const photo of photos) {
      expect(dishes.has(photo.dish)).toBe(true);
      const original = await stat(`${SEED_ASSETS_DIR}/${photo.dish}/original.jpg`);
      expect(original.size).toBe(photo.bytes);
      // The prepared sizes of ADR-040: AVIF and WebP at 320, 640 and 1280, never upscaled.
      expect(photo.variants.map((variant) => `${String(variant.width)}.${variant.format}`)).toEqual(
        ['320.avif', '320.webp', '640.avif', '640.webp', '1280.avif', '1280.webp'],
      );
      for (const variant of photo.variants) {
        const file = await stat(
          `${SEED_ASSETS_DIR}/${photo.dish}/${String(variant.width)}.${variant.format}`,
        );
        expect(file.size).toBe(variant.bytes);
        expect(variant.height).toBe(Math.round((variant.width * photo.height) / photo.width));
      }
    }
  });

  it('keeps each photo where the API and worker would put it', async () => {
    const [photo] = await loadSeedPhotos();
    if (!photo) throw new Error('missing photo');
    const id = seedPhotoAssetId(photo.dish);
    expect(isUuidV7(id)).toBe(true);
    expect(seedPhotoAssetId(photo.dish)).toBe(id);
    expect(seedPhotoKeys(ORG, photo)).toEqual({
      original: `uploads/${ORG}/${id}`,
      variants: photo.variants.map(
        (variant) => `${ORG}/${id}/${String(variant.width)}.${variant.format}`,
      ),
    });
    expect(seedPhotoRow(ORG, photo, 'private')).toMatchObject({
      id,
      organizationId: ORG,
      kind: 'image',
      status: 'ready',
      bucket: 'private',
      mime: 'image/jpeg',
      width: photo.width,
      height: photo.height,
      uploadedByUserId: null,
      deletedAt: null,
    });
  });

  it('copies each file once, with a year-long cache on the prepared sizes', async () => {
    const photos = await loadSeedPhotos();
    const storage = new MemoryObjectStorage();
    const puts: { bucket: string; cacheControl?: string }[] = [];
    const put = storage.put.bind(storage);
    storage.put = (input) => {
      puts.push({
        bucket: input.bucket,
        ...(input.cacheControl ? { cacheControl: input.cacheControl } : {}),
      });
      return put(input);
    };
    const target = { storage, publicBucket: 'public', privateBucket: 'private' };

    expect(await uploadSeedPhotos(target, ORG, photos)).toBe(14);
    expect(puts.filter((p) => p.bucket === 'private')).toEqual([
      { bucket: 'private' },
      { bucket: 'private' },
    ]);
    expect(puts.filter((p) => p.bucket === 'public')).toHaveLength(12);
    expect(
      puts
        .filter((p) => p.bucket === 'public')
        .every((p) => p.cacheControl === 'public, max-age=31536000, immutable'),
    ).toBe(true);
    // A second run finds every file already there.
    expect(await uploadSeedPhotos(target, ORG, photos)).toBe(0);
  });

  it('points only the photographed dishes at their photo', () => {
    const plain = buildTenantRows(SECRET);
    expect(plain.menuItems.every((item) => item.imageAssetId === null)).toBe(true);

    const rows = buildTenantRows(SECRET, { photoDishes: ['hummus', 'knefeh'] });
    const withImage = rows.menuItems.filter((item) => item.imageAssetId !== null);
    expect(withImage.map((item) => item.imageAssetId)).toEqual([
      seedPhotoAssetId('hummus'),
      seedPhotoAssetId('knefeh'),
    ]);
    expect(() => buildTenantRows(SECRET, { photoDishes: ['shawarma-pizza'] })).toThrow();
  });
});
