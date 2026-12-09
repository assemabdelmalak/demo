import { describe, expect, it } from 'vitest';

import { type ImageView } from '@radd/shared';

import { fallbackSrc, placeholderUrl, srcSet } from './images';

const image: ImageView = {
  assetId: '0199f2a4-5b6c-7d8e-9f01-23456789abcd',
  width: 1600,
  height: 1200,
  thumbhash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw',
  variants: [
    { format: 'webp', width: 1280, url: 'https://cdn.example/a/1280.webp' },
    { format: 'avif', width: 320, url: 'https://cdn.example/a/320.avif' },
    { format: 'webp', width: 320, url: 'https://cdn.example/a/320.webp' },
    { format: 'avif', width: 1280, url: 'https://cdn.example/a/1280.avif' },
  ],
};

describe('images', () => {
  it('lists each format smallest first, for srcset', () => {
    expect(srcSet(image, 'avif')).toBe(
      'https://cdn.example/a/320.avif 320w, https://cdn.example/a/1280.avif 1280w',
    );
    expect(srcSet(image, 'webp')).toBe(
      'https://cdn.example/a/320.webp 320w, https://cdn.example/a/1280.webp 1280w',
    );
  });

  it('falls back on the largest WebP, or nothing without one', () => {
    expect(fallbackSrc(image)).toBe('https://cdn.example/a/1280.webp');
    expect(fallbackSrc({ ...image, variants: [] })).toBeNull();
  });

  it('turns the thumbhash into a PNG placeholder, ignoring a broken one', () => {
    expect(placeholderUrl(image.thumbhash)).toMatch(/^data:image\/png;base64,/);
    expect(placeholderUrl(null)).toBeNull();
    expect(placeholderUrl('%%%')).toBeNull();
    expect(placeholderUrl('AAA=')).toBeNull();
  });
});
