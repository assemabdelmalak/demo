import { thumbHashToDataURL } from 'thumbhash';

import { type ImageVariantFormat, type SnapshotImage } from '@radd/shared';

/**
 * Showing a published menu's images (ADR-040, ADR-050). The snapshot stores CDN keys, never URLs,
 * so a new CDN host needs no new version; the page joins them to `NEXT_PUBLIC_CDN_URL` here. Each
 * width comes in AVIF and WebP, the browser picks the smallest that fills the slot, and the
 * thumbhash colours the slot while it loads. Pure, for unit tests.
 */

export interface MenuImage {
  width: number;
  height: number;
  thumbhash: string | null;
  variants: { format: ImageVariantFormat; width: number; url: string }[];
}

/** The snapshot's image with full URLs, or null when there is no image or no variant to show. */
export function menuImage(image: SnapshotImage | null, cdnUrl: string): MenuImage | null {
  if (!image || image.variants.length === 0) return null;
  const base = cdnUrl.replace(/\/+$/, '');
  return {
    width: image.width,
    height: image.height,
    thumbhash: image.thumbhash,
    variants: image.variants.map((variant) => ({
      format: variant.format,
      width: variant.width,
      url: `${base}/${variant.key.replace(/^\/+/, '')}`,
    })),
  };
}

/** `srcset` of one format, smallest first: `url 320w, url 640w`. */
export function srcSet(image: MenuImage, format: ImageVariantFormat): string {
  return image.variants
    .filter((variant) => variant.format === format)
    .sort((a, b) => a.width - b.width)
    .map((variant) => `${variant.url} ${String(variant.width)}w`)
    .join(', ');
}

/** The largest WebP, for browsers that read no `<source>`; null if the image has none. */
export function fallbackSrc(image: MenuImage): string | null {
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
