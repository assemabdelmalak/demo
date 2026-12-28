import { getTranslations } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';

import { FloorScreen } from '@/components/floor/floor-screen';
import { loadLiveFloor, renderClock } from '@/lib/floor.server';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('nav.floor');

/**
 * The live floor for owners and managers (P5-T03.c, ADR-072): the staff's screen, of the
 * restaurant in the URL. The layout has checked who they are; another organisation's restaurant is
 * a 404. They sign in themselves, never with a tablet's PIN.
 */
export default async function OwnerFloorPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const restaurant = await requireRestaurant(rid);
  const [floor, t] = await Promise.all([loadLiveFloor(restaurant.id), getTranslations()]);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-title font-semibold">{t('nav.floor')}</h1>
      <FloorScreen
        restaurantId={restaurant.id}
        currency={restaurant.baseCurrency}
        initial={floor}
        renderedAt={renderClock()}
        apiUrl={loadPublicEnv('console').NEXT_PUBLIC_API_URL}
        pinSession={false}
      />
    </div>
  );
}
