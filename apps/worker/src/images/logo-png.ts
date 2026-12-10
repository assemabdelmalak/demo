import sharp from 'sharp';

/** The longest edge of the PNG copy: about 2 cm on a tent at 600 dpi, and a few dozen KB. */
export const LOGO_PNG_EDGE = 600;

/** Bigger variants than this are not read; the largest the worker writes is 1280 px wide. */
export const LOGO_SOURCE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * A PNG copy of a logo variant for the printed table tents (ADR-043), which can embed only PNG or
 * JPEG. Transparency is kept; the source is already upright and has no metadata.
 */
export async function logoPng(source: Uint8Array): Promise<Buffer> {
  return sharp(source, { limitInputPixels: 4096 * 4096 })
    .timeout({ seconds: 30 })
    .resize({
      width: LOGO_PNG_EDGE,
      height: LOGO_PNG_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
}
