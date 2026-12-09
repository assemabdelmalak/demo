import { type ImageView } from '@radd/shared';
import { cn } from '@radd/ui';

import { fallbackSrc, placeholderUrl, srcSet } from '@/lib/images';

/**
 * A processed image: AVIF where the browser reads it, WebP otherwise, at the width the slot needs
 * (`sizes`), over its thumbhash while it loads. A plain `<img>`, not `next/image`: the worker has
 * already made every size, so there is nothing left to optimise.
 */
export function AssetPicture({
  image,
  alt,
  sizes,
  className,
}: {
  image: ImageView;
  alt: string;
  sizes: string;
  className?: string;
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
        loading="lazy"
        decoding="async"
        className={cn('bg-cover bg-center', className)}
        style={placeholder ? { backgroundImage: `url(${placeholder})` } : undefined}
      />
    </picture>
  );
}
