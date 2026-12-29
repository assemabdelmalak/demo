import sharp from 'sharp';
import { rgbaToThumbHash } from 'thumbhash';

import {
  type AssetFailureReason,
  IMAGE_VARIANT_WIDTHS,
  type ImageVariantFormat,
  imageVariantWidths,
  MAX_IMAGE_PIXELS,
} from '@radd/shared';

// A long-running worker sees each image once: libvips' operation cache would only hold memory.
sharp.cache(false);

/**
 * Encoder settings (ADR-040). AVIF quality is on its own scale, lower than JPEG's or WebP's for
 * the same look; effort 2 is ten times faster than the default 4 for files a few percent larger.
 */
export const ENCODERS = {
  avif: { quality: 55, effort: 2 },
  webp: { quality: 70 },
} as const satisfies Record<ImageVariantFormat, object>;

/** No single sharp pipeline may run longer than this; a stuck decode must not hold a worker. */
export const PIPELINE_TIMEOUT_SECONDS = 30;

/** The largest edge of the thumbhash source; the format allows at most 100. */
const THUMBHASH_EDGE = 100;

const SHARP_FORMATS: Record<string, string> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** A file the worker will not publish, and why; the asset is failed with this reason. */
export class AssetRejection extends Error {
  constructor(readonly reason: AssetFailureReason) {
    super(`asset rejected: ${reason}`);
    this.name = 'AssetRejection';
  }
}

export interface ImageVariantOutput {
  format: ImageVariantFormat;
  width: number;
  height: number;
  body: Buffer;
}

export interface ProcessedImage {
  /** The original's size once turned upright. */
  width: number;
  height: number;
  thumbhash: string;
  variants: ImageVariantOutput[];
}

/** Orientations 5 to 8 turn the image a quarter, so width and height swap once it is upright. */
const swapsAxes = (orientation: number | undefined) =>
  orientation !== undefined && orientation >= 5 && orientation <= 8;

/**
 * An uploaded picture's size once turned upright, from its header alone. Throws `AssetRejection`
 * when it is not a picture of its declared type or decodes to an enormous canvas.
 */
export async function uprightSize(
  bytes: Uint8Array,
  mime: string,
): Promise<{ width: number; height: number }> {
  // Without the pixel limit, so an oversized image is named as such below.
  const metadata = await sharp(bytes, { limitInputPixels: false })
    .metadata()
    .catch(() => {
      throw new AssetRejection('unreadable');
    });
  if (metadata.format !== SHARP_FORMATS[mime]) throw new AssetRejection('type_mismatch');
  if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) throw new AssetRejection('too_large');
  return swapsAxes(metadata.orientation)
    ? { width: metadata.height, height: metadata.width }
    : { width: metadata.width, height: metadata.height };
}

/**
 * Turns an uploaded photo into what diners download (ARCHITECTURE §11): upright, in sRGB, every
 * width of `IMAGE_VARIANT_WIDTHS` up to the original's, in AVIF and WebP, and a thumbhash. Only
 * decoded pixels are re-encoded, so nothing of the original file survives: no EXIF (the place a
 * photo was taken), no comments, and nothing appended after the image (Android motion photos carry
 * a video there).
 *
 * The file was already checked against its declared type by signature; sharp must read the same
 * format. Throws `AssetRejection` for a file that cannot be published; anything else it throws is
 * an operational error worth a retry.
 */
export async function processImage(bytes: Uint8Array, mime: string): Promise<ProcessedImage> {
  const input = () =>
    sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' }).timeout({
      seconds: PIPELINE_TIMEOUT_SECONDS,
    });

  const { width, height } = await uprightSize(bytes, mime);

  // Decode once, upright and no wider than the largest variant; every output starts from here.
  const largest = Math.min(width, Math.max(...IMAGE_VARIANT_WIDTHS));
  const base = await input()
    .autoOrient()
    .resize({ width: largest, withoutEnlargement: true })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(() => {
      throw new AssetRejection('unreadable');
    });
  const raw = { width: base.info.width, height: base.info.height, channels: base.info.channels };
  const fromBase = () => sharp(base.data, { raw }).timeout({ seconds: PIPELINE_TIMEOUT_SECONDS });

  const variants: ImageVariantOutput[] = [];
  for (const variantWidth of imageVariantWidths(width)) {
    for (const format of ['avif', 'webp'] as const) {
      const pipeline = fromBase().resize({ width: variantWidth });
      const encoded = await (
        format === 'avif' ? pipeline.avif(ENCODERS.avif) : pipeline.webp(ENCODERS.webp)
      ).toBuffer({ resolveWithObject: true });
      variants.push({
        format,
        width: encoded.info.width,
        height: encoded.info.height,
        body: encoded.data,
      });
    }
  }

  const small = await fromBase()
    .resize(THUMBHASH_EDGE, THUMBHASH_EDGE, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const thumbhash = Buffer.from(
    rgbaToThumbHash(small.info.width, small.info.height, small.data),
  ).toString('base64');

  return { width, height, thumbhash, variants };
}
