import { getTranslations } from 'next-intl/server';

import { Alert } from '@radd/ui';

import { MenuEditor } from '@/components/menu/menu-editor';
import { loadMenuDraft } from '@/lib/menu.server';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('nav.menu');

/**
 * The menu editor (P2-T03 categories and kitchen stations, P2-T04.b dishes, P2-T07.b a dish's
 * allergens; dates in the restaurant's timezone). Owners and managers
 * reach it (`menu.edit`); the API checks every change.
 */
export default async function MenuPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [draft, restaurant, t] = await Promise.all([
    loadMenuDraft(rid),
    requireRestaurant(rid),
    getTranslations(),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.menu')}</h1>
        <p className="text-body text-muted">{t('menu.intro')}</p>
      </header>
      <Alert tone="info">{t('menu.publishNote')}</Alert>
      <MenuEditor initial={draft} timeZone={restaurant.timezone} />
    </div>
  );
}
