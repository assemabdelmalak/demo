import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';

import { KitchenScreen } from '@/components/kitchen/kitchen-screen';
import { floorRestaurant, loadKitchenBoard, renderClock } from '@/lib/floor.server';
import { pageMetadata } from '@/lib/metadata';
import { restaurantName } from '@/lib/restaurant-name';
import { loadMe } from '@/lib/session.server';

export const generateMetadata = () => pageMetadata('nav.kitchen');

/**
 * The kitchen display (P4-T10, ADR-064): every order the kitchen has to make, live. Kitchen
 * members reach it from their shell, signed in or through a shared tablet's PIN (whose calls the
 * console relays, ADR-026). An organisation with several restaurants picks one with `?r=`.
 */
export default async function KitchenPage({
  searchParams,
}: {
  searchParams: Promise<{ r?: string | string[] }>;
}) {
  const asked = (await searchParams).r;
  const [scope, me, t, locale] = await Promise.all([
    floorRestaurant(typeof asked === 'string' ? asked : undefined),
    loadMe(),
    getTranslations(),
    getLocale(),
  ]);
  if (!scope) {
    return (
      <div className="flex max-w-2xl flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.kitchen')}</h1>
        <p className="text-body text-muted">{t('kitchen.noRestaurant')}</p>
      </div>
    );
  }
  const { restaurant, restaurants } = scope;
  const board = await loadKitchenBoard(restaurant.id);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="text-title font-semibold">{t('nav.kitchen')}</h1>
        {restaurants.length > 1 ? (
          <nav aria-label={t('kitchen.restaurants')} className="flex flex-wrap gap-2 text-small">
            {restaurants.map((candidate) => (
              <Link
                key={candidate.id}
                href={`/kitchen?r=${candidate.id}`}
                aria-current={candidate.id === restaurant.id ? 'page' : undefined}
                className="rounded-chip border border-border px-3 py-1 aria-[current=page]:bg-primary aria-[current=page]:text-on-primary"
              >
                <bdi>{restaurantName(candidate, locale)}</bdi>
              </Link>
            ))}
          </nav>
        ) : (
          <p className="text-small text-muted">
            <bdi>{restaurantName(restaurant, locale)}</bdi>
          </p>
        )}
      </header>
      <KitchenScreen
        restaurantId={restaurant.id}
        initial={board}
        renderedAt={renderClock()}
        apiUrl={loadPublicEnv('console').NEXT_PUBLIC_API_URL}
        pinSession={me?.session.pinSession ?? false}
      />
    </div>
  );
}
