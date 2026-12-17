import { cn } from '@radd/ui';

import { fallbackSrc, type MenuImage, placeholderUrl, srcSet } from '@/lib/images';

/**
 * A processed image (ADR-040, ADR-050): AVIF where the browser reads it, WebP otherwise, at the
 * width the slot needs (`sizes`), over its thumbhash while it loads. The width and height are
 * always set, so the slot keeps its size and nothing moves when the picture arrives. A plain
 * `<img>`, not `next/image`: the worker has already made every size.
 *
 * `priority` is for the first screen's largest pictures (the cover, or with no cover the first
 * dish photos, P3-T08): loaded at once and first, and decoded with the page so they paint early.
 */
export function MenuPicture({
  image,
  alt,
  sizes,
  className,
  priority = false,
  loading,
}: {
  image: MenuImage;
  alt: string;
  sizes: string;
  className?: string;
  priority?: boolean;
  /** Without `priority`: `lazy` unless the picture is among the first on the page. */
  loading?: 'eager' | 'lazy';
}) {
  const src = fallbackSrc(image);
  if (!src) return null;
  const placeholder = placeholderUrl(image.thumbhash);
  return (
    <picture>
      <source type="image/avif" srcSet={srcSet(image, 'avif')} sizes={sizes} />
      <source type="image/webp" srcSet={srcSet(image, 'webp')} sizes={sizes} />
      <img
        src={src}
        alt={alt}
        width={image.width}
        height={image.height}
        sizes={sizes}
        loading={priority ? 'eager' : (loading ?? 'lazy')}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding={priority ? 'auto' : 'async'}
        className={cn('bg-cover bg-center', className)}
        style={placeholder ? { backgroundImage: `url(${placeholder})` } : undefined}
      />
    </picture>
  );
}
