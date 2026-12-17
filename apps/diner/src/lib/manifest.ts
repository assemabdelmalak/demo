import { type MenuImage } from '@/lib/images';

/**
 * A restaurant's web app manifest (P3-T06, ADR-055): what a phone shows when a diner adds the
 * menu to the home screen from the browser's menu. The restaurant's name, its theme colours, its
 * logo as the icon (the Radd mark when it has none), and the menu as the start page. The menu
 * never asks to be installed (`ServiceWorkerSetup` turns the browser's prompt down). Pure, for
 * unit tests.
 */

export interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  theme_color: string;
  background_color: string;
  lang: string;
  dir: 'ltr' | 'rtl';
  icons: { src: string; sizes: string; type: string; purpose: 'any' }[];
}

/** Home screens cut longer names; the full name stays in `name`. */
const SHORT_NAME_LENGTH = 12;

export function webAppManifest({
  slug,
  name,
  colors,
  logo,
  lang,
  dir,
}: {
  slug: string;
  name: string;
  colors: { primary: string; surface: string };
  logo: MenuImage | null;
  lang: string;
  dir: 'ltr' | 'rtl';
}): WebAppManifest {
  const path = `/r/${encodeURIComponent(slug)}`;
  // Cut between letters as a reader sees them, so no accent or Arabic mark is split off.
  const chars = Array.from(
    new Intl.Segmenter(lang, { granularity: 'grapheme' }).segment(name),
    ({ segment }) => segment,
  );
  const ratio = logo ? logo.height / logo.width : 1;
  const icons = (logo?.variants ?? [])
    .filter((variant) => variant.format === 'webp')
    .sort((a, b) => a.width - b.width)
    .map((variant) => ({
      src: variant.url,
      sizes: `${String(variant.width)}x${String(Math.round(variant.width * ratio))}`,
      type: 'image/webp',
      purpose: 'any' as const,
    }));
  return {
    id: path,
    name,
    short_name:
      chars.length > SHORT_NAME_LENGTH ? chars.slice(0, SHORT_NAME_LENGTH).join('') : name,
    start_url: path,
    scope: path,
    display: 'standalone',
    theme_color: colors.primary,
    background_color: colors.surface,
    lang,
    dir,
    icons: [...icons, { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
