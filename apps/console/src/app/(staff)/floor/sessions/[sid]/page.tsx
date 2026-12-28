import { notFound } from 'next/navigation';

import { loadPublicEnv } from '@radd/config/env';

import { TableDetailScreen } from '@/components/table-detail/table-detail-screen';
import { billPowers } from '@/lib/bill-changes';
import { floorRestaurant, loadTableDetail, renderClock } from '@/lib/floor.server';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';
import { currentMember } from '@/lib/session.server';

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
  const [scope, member] = await Promise.all([
    floorRestaurant(typeof asked === 'string' ? asked : undefined),
    currentMember(),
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
      renderedAt={renderClock()}
      apiUrl={loadPublicEnv('console').NEXT_PUBLIC_API_URL}
      pinSession={member?.pinSession ?? false}
      billPowers={billPowers(member)}
    />
  );
}
