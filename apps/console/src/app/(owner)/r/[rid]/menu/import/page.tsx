import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';

import { MenuImportScreen } from '@/components/import/menu-import-screen';
import { loadCurrentImport } from '@/lib/import.server';
import { pageMetadata } from '@/lib/metadata';
import { restaurantPath } from '@/lib/navigation';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('imports.title');

/** Reading a paper menu with AI (P6-T03): owners and managers (`import.run`); the API checks. */
export default async function ImportPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const restaurant = await requireRestaurant(rid);
  const [current, t] = await Promise.all([loadCurrentImport(rid), getTranslations('imports')]);
  return (
    <div className="flex flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <Link
          href={restaurantPath(restaurant.id)}
          className="inline-flex min-h-11 items-center gap-1.5 self-start text-small font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />
          {t('back')}
        </Link>
        <h1 className="text-title font-semibold">{t('title')}</h1>
        <p className="text-body text-muted">{t('intro')}</p>
      </header>
      <MenuImportScreen
        restaurant={{
          id: restaurant.id,
          defaultLocale: restaurant.defaultLocale,
          enabledLocales: restaurant.enabledLocales,
        }}
        initial={current}
        apiUrl={loadPublicEnv('console').NEXT_PUBLIC_API_URL}
      />
    </div>
  );
}
