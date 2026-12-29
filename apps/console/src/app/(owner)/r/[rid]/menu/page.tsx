import { FileUp } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { loadEnv } from '@radd/config/env';
import { Button } from '@radd/ui';

import { MenuEditor } from '@/components/menu/menu-editor';
import { PublishBar } from '@/components/publish/publish-bar';
import { loadMenuDraft } from '@/lib/menu.server';
import { pageMetadata } from '@/lib/metadata';
import { restaurantPath } from '@/lib/navigation';
import { loadDraftSummary } from '@/lib/publish.server';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('nav.menu');

/**
 * The menu editor (P2-T03 categories and kitchen stations, P2-T04.b dishes, P2-T07.b a dish's
 * allergens; dates in the restaurant's timezone) with the publish bar (P2-T08.b). Owners and
 * managers reach it (`menu.edit`); the API checks every change.
 */
export default async function MenuPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [draft, summary, restaurant, t] = await Promise.all([
    loadMenuDraft(rid),
    loadDraftSummary(rid),
    requireRestaurant(rid),
    getTranslations(),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.menu')}</h1>
        <p className="text-body text-muted">{t('menu.intro')}</p>
        <Button asChild variant="secondary" className="self-start">
          <Link href={`${restaurantPath(rid)}/import`}>
            <FileUp aria-hidden="true" />
            {t('imports.link')}
          </Link>
        </Button>
      </header>
      <PublishBar
        restaurantId={rid}
        initial={summary}
        currency={restaurant.baseCurrency}
        defaultLocale={restaurant.defaultLocale}
        timeZone={restaurant.timezone}
        dinerPublicUrl={loadEnv('console').DINER_PUBLIC_URL}
      />
      <MenuEditor initial={draft} timeZone={restaurant.timezone} />
    </div>
  );
}
