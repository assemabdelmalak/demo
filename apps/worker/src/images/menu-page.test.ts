import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { MENU_PAGE_MAX_EDGE, MENU_PAGE_MIN_EDGE } from '@radd/shared';

import { processMenuPage } from './menu-page';
import { AssetRejection } from './process-image';

const plain = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#d8c9a8' } });

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AssetRejection);
  return (error as AssetRejection).reason;
}

describe('processMenuPage (ADR-076)', { timeout: 30_000 }, () => {
  it('turns a phone photo upright, scales it and drops everything hidden in it', async () => {
    const photo = await plain(4000, 3000)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExif({
        IFD0: { Make: 'RaddCam' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '33/1 53/1 0/1' },
      })
      .toBuffer();
    // A motion photo carries a video after the picture.
    const page = await processMenuPage(
      Buffer.concat([photo, Buffer.from('ftypmp42 a short video')]),
      'image/jpeg',
    );
    expect(page).toMatchObject({ width: 1932, height: MENU_PAGE_MAX_EDGE });
    const metadata = await sharp(page.body).metadata();
    expect(metadata).toMatchObject({ format: 'jpeg', width: 1932, height: MENU_PAGE_MAX_EDGE });
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
    for (const secret of ['RaddCam', 'ftypmp42']) expect(page.body.includes(secret)).toBe(false);
  });

  it('never enlarges a page, and puts a see-through one on white', async () => {
    const png = await sharp({
      create: { width: 700, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const page = await processMenuPage(png, 'image/png');
    expect(page).toMatchObject({ width: 700, height: 900 });
    const { channels } = await sharp(page.body).stats();
    expect(channels.map((channel) => Math.round(channel.mean))).toEqual([255, 255, 255]);
  });

  it('refuses a page whose short edge is under 600 px, either way up', async () => {
    const size = MENU_PAGE_MIN_EDGE;
    for (const [width, height] of [
      [size - 1, 2000],
      [2000, size - 1],
    ] as const) {
      const photo = await plain(width, height).jpeg().toBuffer();
      expect(await rejection(processMenuPage(photo, 'image/jpeg'))).toBe('too_small');
    }
    const enough = await plain(size, 2000).jpeg().toBuffer();
    await expect(processMenuPage(enough, 'image/jpeg')).resolves.toMatchObject({ width: size });
  });

  it('keeps the noisiest photo under what the provider takes', async () => {
    const noise = await sharp({
      create: {
        width: 2576,
        height: 2576,
        channels: 3,
        background: '#888',
        noise: { type: 'gaussian', mean: 128, sigma: 80 },
      },
    })
      .jpeg({ quality: 80 })
      .toBuffer();
    const page = await processMenuPage(noise, 'image/jpeg');
    // 10 MB in base64.
    expect(page.body.byteLength * (4 / 3)).toBeLessThan(10_000_000);
  });

  it('refuses a file that lies about its type or is cut short', async () => {
    const jpeg = await plain(800, 800).jpeg().toBuffer();
    expect(await rejection(processMenuPage(jpeg, 'image/png'))).toBe('type_mismatch');
    const cut = jpeg.subarray(0, jpeg.length / 2);
    expect(await rejection(processMenuPage(cut, 'image/jpeg'))).toBe('unreadable');
  });
});
