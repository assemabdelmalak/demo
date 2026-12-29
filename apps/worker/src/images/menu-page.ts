import sharp from 'sharp';

import { MAX_IMAGE_PIXELS, MENU_PAGE_MAX_EDGE, MENU_PAGE_MIN_EDGE } from '@radd/shared';

import { AssetRejection, PIPELINE_TIMEOUT_SECONDS, uprightSize } from './process-image';

export interface MenuPagePicture {
  width: number;
  height: number;
  /** A JPEG. */
  body: Buffer;
}

/** The model's provider takes 10 MB in base64, so 7.5 MB of picture; this leaves some room. */
const MAX_BYTES = 7_000_000;

/** Full colour detail (4:4:4) keeps thin coloured print sharp; the second is for a noisy photo. */
const QUALITIES = [88, 70] as const;

/**
 * The one copy of a photographed menu page that is kept (ADR-076): upright, at most
 * `MENU_PAGE_MAX_EDGE` long, a plain JPEG on white. Only decoded pixels are re-encoded, so nothing
 * hidden in the photo survives: not the place or time it was taken, not the phone, not a video
 * after it. Throws `AssetRejection` (`too_small` when its print could not be read).
 */
export async function processMenuPage(bytes: Uint8Array, mime: string): Promise<MenuPagePicture> {
  const original = await uprightSize(bytes, mime);
  if (Math.min(original.width, original.height) < MENU_PAGE_MIN_EDGE) {
    throw new AssetRejection('too_small');
  }
  const base = await sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' })
    .timeout({ seconds: PIPELINE_TIMEOUT_SECONDS })
    .autoOrient()
    .resize({
      width: MENU_PAGE_MAX_EDGE,
      height: MENU_PAGE_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(() => {
      throw new AssetRejection('unreadable');
    });
  const { width, height, channels } = base.info;
  let body = Buffer.alloc(0);
  for (const quality of QUALITIES) {
    body = await sharp(base.data, { raw: { width, height, channels } })
      .timeout({ seconds: PIPELINE_TIMEOUT_SECONDS })
      .jpeg({ quality, chromaSubsampling: '4:4:4' })
      .toBuffer();
    if (body.byteLength <= MAX_BYTES) break;
  }
  return { width, height, body };
}
