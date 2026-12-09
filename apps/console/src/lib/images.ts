import { thumbHashToDataURL } from 'thumbhash';

import { type ImageView, type ImageVariantFormat } from '@radd/shared';

/**
 * Showing processed images (ADR-040): each width in AVIF and WebP, the browser picks the smallest
 * that fills the slot, and the thumbhash colours the slot while it loads. Pure, for unit tests.
 */

/** `srcset` of one format, smallest first: `url 320w, url 640w`. */
export function srcSet(image: ImageView, format: ImageVariantFormat): string {
  return image.variants
    .filter((variant) => variant.format === format)
    .sort((a, b) => a.width - b.width)
    .map((variant) => `${variant.url} ${String(variant.width)}w`)
    .join(', ');
}

/** The largest WebP, for browsers that read no `<source>`; null if the image has none. */
export function fallbackSrc(image: ImageView): string | null {
  const webp = image.variants
    .filter((variant) => variant.format === 'webp')
    .sort((a, b) => b.width - a.width);
  return webp[0]?.url ?? null;
}

/** The thumbhash as a tiny PNG data URL, or null when there is none or it cannot be read. */
export function placeholderUrl(thumbhash: string | null): string | null {
  if (!thumbhash) return null;
  try {
    const bytes = Uint8Array.from(atob(thumbhash), (char) => char.charCodeAt(0));
    return bytes.length >= 5 ? thumbHashToDataURL(bytes) : null;
  } catch {
    return null;
  }
}
