import { getTranslations } from 'next-intl/server';

import { loadEnv } from '@radd/config/env';

import { TablesEditor } from '@/components/tables/tables-editor';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';
import { loadFloor } from '@/lib/tables.server';

export const generateMetadata = () => pageMetadata('nav.tables');

/**
 * Tables and QR codes (P2-T10.b, ADR-043): the floor by area, each table's code, and printing
 * the table tents. Owners and managers reach it (`tables.manage`); the API checks every change.
 */
export default async function TablesPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [floor, restaurant, t] = await Promise.all([
    loadFloor(rid),
    requireRestaurant(rid),
    getTranslations(),
  ]);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.tables')}</h1>
        <p className="text-body text-muted">{t('tables.intro')}</p>
      </header>
      <TablesEditor
        initial={floor}
        restaurant={{
          id: restaurant.id,
          defaultLocale: restaurant.defaultLocale,
          enabledLocales: restaurant.enabledLocales,
          name: restaurant.name,
          hasLogo: restaurant.logoAssetId !== null,
        }}
        dinerPublicUrl={loadEnv('console').DINER_PUBLIC_URL}
      />
    </div>
  );
}
