import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { type ObjectStorage } from '@radd/storage';

import { type AssetVariant } from '../schema/restaurants.js';
import { seedId } from './ids.js';

/**
 * The demo restaurant's dish photos (SEED_DATA, P2-T02.c): two generated placeholders, already
 * prepared by the worker's own `processImage` and committed in `infra/seed-assets/` (made with
 * `pnpm --filter @radd/worker seed-photos`). The seed only copies them into storage and writes
 * their rows as `ready`, so its content is the same on every run and nothing waits for the worker.
 */

/** `infra/seed-assets/`, found from this file in `src/seed/` and in `dist/seed/` alike. */
export const SEED_ASSETS_DIR = fileURLToPath(
  new URL('../../../../infra/seed-assets/', import.meta.url),
);

/** Uploads keep a year-long immutable cache, like the worker's (ADR-040). */
const VARIANT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const manifestSchema = z.object({
  photos: z
    .array(
      z.object({
        dish: z.string().regex(/^[a-z0-9-]+$/),
        filename: z.string().min(1),
        mime: z.literal('image/jpeg'),
        bytes: z.int().positive(),
        width: z.int().positive(),
        height: z.int().positive(),
        thumbhash: z.string().min(1),
        variants: z
          .array(
            z.object({
              format: z.enum(['avif', 'webp']),
              width: z.int().positive(),
              height: z.int().positive(),
              bytes: z.int().positive(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

export type SeedPhoto = z.infer<typeof manifestSchema>['photos'][number];

/** The asset ID of a seeded dish photo. */
export const seedPhotoAssetId = (dish: string) => seedId('asset', `photo/${dish}`);

/** Where a seeded photo's original and each prepared size are stored (ADR-040's keys). */
export function seedPhotoKeys(organizationId: string, photo: SeedPhoto) {
  const assetId = seedPhotoAssetId(photo.dish);
  return {
    original: `uploads/${organizationId}/${assetId}`,
    variants: photo.variants.map(
      (variant) => `${organizationId}/${assetId}/${String(variant.width)}.${variant.format}`,
    ),
  };
}

export async function loadSeedPhotos(dir = SEED_ASSETS_DIR): Promise<SeedPhoto[]> {
  const raw: unknown = JSON.parse(await readFile(`${dir}/manifest.json`, 'utf8'));
  return manifestSchema.parse(raw).photos;
}

/** The asset row of a seeded photo: processed, with the same content on every run. */
export function seedPhotoRow(organizationId: string, photo: SeedPhoto, privateBucket: string) {
  const keys = seedPhotoKeys(organizationId, photo);
  return {
    id: seedPhotoAssetId(photo.dish),
    organizationId,
    kind: 'image' as const,
    bucket: privateBucket,
    storageKey: keys.original,
    mime: photo.mime,
    bytes: photo.bytes,
    width: photo.width,
    height: photo.height,
    thumbhash: photo.thumbhash,
    variants: photo.variants.map((variant, index): AssetVariant => ({
      format: variant.format,
      width: variant.width,
      key: keys.variants[index] ?? '',
      bytes: variant.bytes,
    })),
    status: 'ready',
    failureReason: null,
    originalFilename: photo.filename,
    uploadedByUserId: null,
    deletedAt: null,
  };
}

/** Storage for the seed's photos; without it the seed leaves them out. */
export interface SeedStorage {
  storage: ObjectStorage;
  publicBucket: string;
  privateBucket: string;
}

/**
 * Copies each photo's original (private) and prepared sizes (public) into storage, skipping an
 * object already there at the right size. Returns how many objects it wrote.
 */
export async function uploadSeedPhotos(
  target: SeedStorage,
  organizationId: string,
  photos: readonly SeedPhoto[],
  dir = SEED_ASSETS_DIR,
): Promise<number> {
  let written = 0;
  const copy = async (
    bucket: string,
    key: string,
    file: string,
    contentType: string,
    cacheControl?: string,
  ) => {
    const body = new Uint8Array(await readFile(`${dir}/${file}`));
    const stored = await target.storage.head(bucket, key);
    if (stored?.contentLength === body.length) return;
    await target.storage.put({
      bucket,
      key,
      body,
      contentType,
      ...(cacheControl ? { cacheControl } : {}),
    });
    written += 1;
  };
  for (const photo of photos) {
    const keys = seedPhotoKeys(organizationId, photo);
    await copy(target.privateBucket, keys.original, `${photo.dish}/original.jpg`, photo.mime);
    for (const [index, variant] of photo.variants.entries()) {
      await copy(
        target.publicBucket,
        keys.variants[index] ?? '',
        `${photo.dish}/${String(variant.width)}.${variant.format}`,
        `image/${variant.format}`,
        VARIANT_CACHE_CONTROL,
      );
    }
  }
  return written;
}
