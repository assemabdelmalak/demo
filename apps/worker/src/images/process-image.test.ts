import { crc32 } from 'node:zlib';

import sharp from 'sharp';
import { thumbHashToApproximateAspectRatio } from 'thumbhash';
import { describe, expect, it } from 'vitest';

import { AssetRejection, processImage } from './process-image';

/** A photo-like JPEG, as a phone saves it: rotated by tag, with EXIF that includes a location. */
async function phonePhoto(width: number, height: number, orientation = 6) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 180, g: 120, b: 60 },
      noise: { type: 'gaussian', mean: 128, sigma: 8 },
    },
  })
    .jpeg({ quality: 90 })
    .withMetadata({ orientation })
    .withExif({
      IFD0: { Make: 'RaddCam', Model: 'Test' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '33/1 53/1 0/1' },
    })
    .toBuffer();
}

const logo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 20, g: 90, b: 60, alpha: 0.5 } } })
    .png()
    .toBuffer();

/** A valid PNG whose header claims other dimensions, with the header's checksum fixed. */
async function pngClaiming(width: number, height: number) {
  const png = Buffer.from(await logo(1, 1));
  // Signature (8), IHDR length (4), "IHDR" (4), then width and height, then the chunk's CRC.
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  return png;
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AssetRejection);
  return (error as AssetRejection).reason;
}

// Encoding AVIF is CPU-bound; leave room for a busy CI runner.
describe('processImage (ADR-040)', { timeout: 30_000 }, () => {
  it('turns a phone photo upright and makes every width in AVIF and WebP', async () => {
    const source = await phonePhoto(1400, 1300);
    expect((await sharp(source).metadata()).exif).toBeDefined();

    const image = await processImage(source, 'image/jpeg');

    // Orientation 6: stored landscape, shown portrait.
    expect([image.width, image.height]).toEqual([1300, 1400]);
    expect(image.variants.map((variant) => [variant.format, variant.width])).toEqual([
      ['avif', 320],
      ['webp', 320],
      ['avif', 640],
      ['webp', 640],
      ['avif', 1280],
      ['webp', 1280],
    ]);
    for (const variant of image.variants) {
      const metadata = await sharp(variant.body).metadata();
      expect(metadata.format).toBe(variant.format === 'avif' ? 'heif' : 'webp');
      expect([metadata.width, metadata.height]).toEqual([variant.width, variant.height]);
      expect(variant.height).toBeGreaterThan(variant.width);
      // Nothing of the original's metadata survives: no EXIF, no location, no orientation tag.
      expect(metadata.exif).toBeUndefined();
      expect(metadata.xmp).toBeUndefined();
      expect(metadata.orientation).toBeUndefined();
      expect(variant.body.includes('RaddCam')).toBe(false);
    }
  });

  it('computes a thumbhash with the image’s shape', async () => {
    const image = await processImage(await phonePhoto(600, 400), 'image/jpeg');
    const hash = Buffer.from(image.thumbhash, 'base64');
    expect(hash.byteLength).toBeGreaterThan(5);
    expect(thumbHashToApproximateAspectRatio(hash)).toBeCloseTo(400 / 600, 1);
  });

  it('never enlarges a small image and keeps its transparency', async () => {
    const image = await processImage(await logo(200, 100), 'image/png');
    expect([image.width, image.height]).toEqual([200, 100]);
    expect(image.variants.map((variant) => [variant.format, variant.width])).toEqual([
      ['avif', 200],
      ['webp', 200],
    ]);
    for (const variant of image.variants) {
      expect((await sharp(variant.body).metadata()).hasAlpha).toBe(true);
    }
  });

  it('reads WebP', async () => {
    const webp = await sharp(await logo(700, 400))
      .webp()
      .toBuffer();
    const image = await processImage(webp, 'image/webp');
    expect(image.variants.map((variant) => variant.width)).toEqual([320, 320, 640, 640, 700, 700]);
  });

  it('publishes only the image of a photo with data after it (Android motion photos)', async () => {
    const photo = await phonePhoto(800, 600, 1);
    const video = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypmp42'),
      Buffer.alloc(4096, 7),
    ]);
    const image = await processImage(Buffer.concat([photo, video]), 'image/jpeg');
    expect([image.width, image.height]).toEqual([800, 600]);
    for (const variant of image.variants) expect(variant.body.includes('ftypmp42')).toBe(false);
  });

  it('refuses a file sharp reads as another format than declared', async () => {
    expect(await rejection(processImage(await logo(10, 10), 'image/jpeg'))).toBe('type_mismatch');
    const jpeg = await phonePhoto(10, 10, 1);
    expect(await rejection(processImage(jpeg, 'image/webp'))).toBe('type_mismatch');
  });

  it('refuses a truncated or corrupt image', async () => {
    const photo = await phonePhoto(800, 600, 1);
    expect(await rejection(processImage(photo.subarray(0, photo.length / 2), 'image/jpeg'))).toBe(
      'unreadable',
    );
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 1)]);
    expect(await rejection(processImage(garbage, 'image/jpeg'))).toBe('unreadable');
  });

  it('refuses an image of more than 100 megapixels before decoding it', async () => {
    // A few hundred bytes that would decode to 400 million pixels.
    const bomb = await pngClaiming(20_000, 20_000);
    expect(bomb.byteLength).toBeLessThan(1_000);
    expect(await rejection(processImage(bomb, 'image/png'))).toBe('too_large');
  });
});
