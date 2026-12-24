import { notFound } from 'next/navigation';

import { loadPublicEnv } from '@radd/config/env';

import { TableDetailScreen } from '@/components/table-detail/table-detail-screen';
import { floorRestaurant, loadTableDetail } from '@/lib/floor.server';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';
import { loadMe } from '@/lib/session.server';

export const generateMetadata = () => pageMetadata('nav.floor');

/**
 * A table's detail (P4-T09.b, ADR-064): everyone at the table with their dishes, and what staff
 * do there. Opened from a table's tile on the floor, with the floor's `?r=` for the restaurant.
 */
export default async function TableDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ sid: string }>;
  searchParams: Promise<{ r?: string | string[] }>;
}) {
  const [{ sid }, asked] = await Promise.all([params, searchParams.then((search) => search.r)]);
  const [scope, me] = await Promise.all([
    floorRestaurant(typeof asked === 'string' ? asked : undefined),
    loadMe(),
  ]);
  if (!scope) notFound();
  const { restaurant } = scope;
  const [detail, settings] = await Promise.all([
    loadTableDetail(restaurant.id, sid),
    requireRestaurant(restaurant.id),
  ]);
  return (
    <TableDetailScreen
      restaurantId={restaurant.id}
      currency={settings.baseCurrency}
      timeZone={settings.timezone}
      initial={detail}
      apiUrl={loadPublicEnv('console').NEXT_PUBLIC_API_URL}
      pinSession={me?.session.pinSession ?? false}
    />
  );
}
