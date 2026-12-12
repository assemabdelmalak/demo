import { describe, expect, it } from 'vitest';

import { webAppManifest } from './manifest';

const colors = { primary: '#b5432a', surface: '#fffaf3' };

describe('webAppManifest', () => {
  it('names the restaurant, uses its colours and starts at its menu', () => {
    const manifest = webAppManifest({
      slug: 'beit-tayta',
      name: 'Beit Tayta',
      colors,
      logo: null,
      lang: 'en',
      dir: 'ltr',
    });
    expect(manifest).toMatchObject({
      id: '/r/beit-tayta',
      name: 'Beit Tayta',
      short_name: 'Beit Tayta',
      start_url: '/r/beit-tayta',
      scope: '/r/beit-tayta',
      display: 'standalone',
      theme_color: '#b5432a',
      background_color: '#fffaf3',
    });
    expect(manifest.icons).toEqual([
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ]);
  });

  it('uses the logo in WebP, smallest first, with its real size', () => {
    const manifest = webAppManifest({
      slug: 'x',
      name: 'X',
      colors,
      lang: 'en',
      dir: 'ltr',
      logo: {
        width: 1000,
        height: 500,
        thumbhash: null,
        variants: [
          { format: 'webp', width: 640, url: 'https://cdn.example/l-640.webp' },
          { format: 'avif', width: 320, url: 'https://cdn.example/l-320.avif' },
          { format: 'webp', width: 320, url: 'https://cdn.example/l-320.webp' },
        ],
      },
    });
    expect(manifest.icons.map((icon) => [icon.src, icon.sizes])).toEqual([
      ['https://cdn.example/l-320.webp', '320x160'],
      ['https://cdn.example/l-640.webp', '640x320'],
      ['/icon.svg', 'any'],
    ]);
  });

  it('shortens a long name without splitting a letter', () => {
    const name = 'مطعم بيت تيتا للمأكولات';
    const manifest = webAppManifest({
      slug: 'x',
      name,
      colors,
      logo: null,
      lang: 'ar',
      dir: 'rtl',
    });
    expect(manifest.name).toBe(name);
    const letters = new Intl.Segmenter('ar', { granularity: 'grapheme' }).segment(
      manifest.short_name,
    );
    expect(Array.from(letters)).toHaveLength(12);
    expect(name.startsWith(manifest.short_name)).toBe(true);
    expect(manifest.dir).toBe('rtl');
  });
});
