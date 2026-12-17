import { type Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale } from 'next-intl/server';

import { type UiLocale } from '@radd/shared/i18n';

import { MenuView } from '@/components/menu-view';
import { menuAvailability } from '@/lib/menu-availability';
import {
  getAvailability,
  getRestaurant,
  getSnapshot,
  MenuRetryError,
} from '@/lib/menu-data.server';
import { pickText } from '@/lib/preview';

/** Read on every visit: the open status and the current version (ADR-049). */
export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ slug: string }>;
  /**
   * `c`: the category shown when the menu is one category at a time (ADR-050); `q`: a search
   * sent with no JavaScript (P3-T05.a), and the filters (`diet`, `avoid`, `max`, `spice`, P3-T05.b)
   * sent the same way.
   */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const found = await getRestaurant(slug);
  if (found.kind !== 'ok') return {};
  const { restaurant } = found.value;
  const locale = (await getLocale()) as UiLocale;
  return {
    title: pickText(restaurant.name, locale, restaurant.defaultLocale),
    // For adding the menu to the home screen (P3-T06).
    manifest: `/r/${encodeURIComponent(restaurant.slug)}/manifest.webmanifest`,
  };
}

/** A restaurant's own link (shared, or on a poster): its menu, with no table. */
export default async function RestaurantPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { c, q, ...filterParams } = await searchParams;
  const found = await getRestaurant(slug);
  if (found.kind !== 'ok') notFound();
  const { restaurant, menuVersion, openStatus } = found.value;
  const [loaded, availability] = await Promise.all([
    getSnapshot(restaurant.id, menuVersion),
    getAvailability(restaurant.id),
  ]);
  if (loaded.kind === 'retry') throw new MenuRetryError();
  if (loaded.kind === 'unavailable') notFound();
  return (
    <MenuView
      snapshot={loaded.snapshot}
      locale={(await getLocale()) as UiLocale}
      openStatus={openStatus}
      lbpRate={availability?.lbpRate ?? null}
      availability={menuAvailability(availability, loaded.snapshot)}
      path={`/r/${encodeURIComponent(slug)}`}
      category={c}
      query={q}
      filterParams={filterParams}
      saveAs={{ version: menuVersion }}
    />
  );
}
