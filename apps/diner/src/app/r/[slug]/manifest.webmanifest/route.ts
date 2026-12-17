import { getLocale } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';
import { dirFor, type UiLocale } from '@radd/shared/i18n';
import { resolveTheme } from '@radd/ui';

import { menuImage } from '@/lib/images';
import { webAppManifest } from '@/lib/manifest';
import { getRestaurant } from '@/lib/menu-data.server';
import { pickText } from '@/lib/preview';

export const dynamic = 'force-dynamic';

/** The restaurant's web app manifest (P3-T06, ADR-055), linked from its menu and table pages. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const found = await getRestaurant(slug);
  if (found.kind !== 'ok') return new Response(null, { status: 404 });
  const { restaurant } = found.value;
  const locale = (await getLocale()) as UiLocale;
  const theme = resolveTheme(restaurant.theme);
  const manifest = webAppManifest({
    slug: restaurant.slug,
    name: pickText(restaurant.name, locale, restaurant.defaultLocale),
    colors: { primary: theme.primary, surface: theme.surface },
    logo: menuImage(restaurant.logo, loadPublicEnv('diner').NEXT_PUBLIC_CDN_URL),
    lang: locale,
    dir: dirFor(locale),
  });
  return Response.json(manifest, {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      // In the diner's language (its cookie), so never kept by a shared cache.
      'cache-control': 'private, max-age=300',
    },
  });
}
