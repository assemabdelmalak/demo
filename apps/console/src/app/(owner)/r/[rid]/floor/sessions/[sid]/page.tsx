import { loadPublicEnv } from '@radd/config/env';

import { TableDetailScreen } from '@/components/table-detail/table-detail-screen';
import { billPowers } from '@/lib/bill-changes';
import { loadTableDetail, renderClock } from '@/lib/floor.server';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';
import { currentMember } from '@/lib/session.server';

export const generateMetadata = () => pageMetadata('nav.floor');

/** A table's detail and its bill for owners and managers (P5-T03.c), from their live floor. */
export default async function OwnerTableDetailPage({
  params,
}: {
  params: Promise<{ rid: string; sid: string }>;
}) {
  const { rid, sid } = await params;
  const restaurant = await requireRestaurant(rid);
  return (
    <TableDetailScreen
      restaurantId={restaurant.id}
      currency={restaurant.baseCurrency}
      timeZone={restaurant.timezone}
      initial={await loadTableDetail(restaurant.id, sid)}
      renderedAt={renderClock()}
      apiUrl={loadPublicEnv('console').NEXT_PUBLIC_API_URL}
      pinSession={false}
      billPowers={billPowers(await currentMember())}
    />
  );
}
