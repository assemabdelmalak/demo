import { describe, expect, it } from 'vitest';

import { type SnapshotImage } from '@radd/shared';

import { fallbackSrc, menuImage, placeholderUrl, srcSet } from './images';

const stored: SnapshotImage = {
  width: 1600,
  height: 900,
  thumbhash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw',
  variants: [
    { format: 'webp', width: 1280, key: 'r/abc/cover/1280.webp' },
    { format: 'avif', width: 320, key: 'r/abc/cover/320.avif' },
    { format: 'webp', width: 320, key: 'r/abc/cover/320.webp' },
    { format: 'avif', width: 1280, key: 'r/abc/cover/1280.avif' },
  ],
};

describe('menuImage', () => {
  it('joins each key to the CDN address, with one slash between them', () => {
    for (const cdn of ['https://cdn.example/assets', 'https://cdn.example/assets/']) {
      const image = menuImage(stored, cdn);
      expect(image?.variants.map((variant) => variant.url)).toEqual([
        'https://cdn.example/assets/r/abc/cover/1280.webp',
        'https://cdn.example/assets/r/abc/cover/320.avif',
        'https://cdn.example/assets/r/abc/cover/320.webp',
        'https://cdn.example/assets/r/abc/cover/1280.avif',
      ]);
      expect(image).toMatchObject({ width: 1600, height: 900, thumbhash: stored.thumbhash });
    }
  });

  it('gives nothing for no image, or an image with no variant', () => {
    expect(menuImage(null, 'https://cdn.example')).toBeNull();
    expect(menuImage({ ...stored, variants: [] }, 'https://cdn.example')).toBeNull();
  });
});

describe('srcSet and fallbackSrc', () => {
  const image = menuImage(stored, 'https://cdn.example')!;

  it('lists each format smallest first', () => {
    expect(srcSet(image, 'avif')).toBe(
      'https://cdn.example/r/abc/cover/320.avif 320w, https://cdn.example/r/abc/cover/1280.avif 1280w',
    );
  });

  it('falls back on the largest WebP, or nothing without one', () => {
    expect(fallbackSrc(image)).toBe('https://cdn.example/r/abc/cover/1280.webp');
    expect(
      fallbackSrc({ ...image, variants: image.variants.filter((v) => v.format === 'avif') }),
    ).toBeNull();
  });
});

describe('placeholderUrl', () => {
  it('turns a thumbhash into a PNG data URL', () => {
    expect(placeholderUrl(stored.thumbhash)).toMatch(/^data:image\/png;base64,/);
  });

  it('gives nothing for no hash, a hash too short or one that is not base64', () => {
    expect(placeholderUrl(null)).toBeNull();
    expect(placeholderUrl('AAA=')).toBeNull();
    expect(placeholderUrl('%%%')).toBeNull();
  });
});
