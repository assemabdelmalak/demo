import { getTranslations } from 'next-intl/server';

import { loadEnv } from '@radd/config/env';

import { AllergenMatrixEditor } from '@/components/allergens/allergen-matrix';
import { PublishBar } from '@/components/publish/publish-bar';
import { loadAllergenMatrix } from '@/lib/allergens.server';
import { pageMetadata } from '@/lib/metadata';
import { loadDraftSummary } from '@/lib/publish.server';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('nav.allergens');

/**
 * The allergen matrix (P2-T07.b, ALLERGEN_SAFETY §3.8): every dish against the 14 allergens, to
 * set and confirm them in one place. Owners and managers reach it (`allergens.edit`); the API
 * checks every change, and confirming needs `allergens.confirm`. Allergen work changes what diners
 * see, so the publish bar (P2-T08.b) is here too.
 */
export default async function AllergensPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [matrix, summary, restaurant, t] = await Promise.all([
    loadAllergenMatrix(rid),
    loadDraftSummary(rid),
    requireRestaurant(rid),
    getTranslations(),
  ]);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.allergens')}</h1>
        <p className="text-body text-muted">{t('allergens.matrix.intro')}</p>
      </header>
      <div className="max-w-3xl">
        <PublishBar
          restaurantId={rid}
          initial={summary}
          currency={restaurant.baseCurrency}
          defaultLocale={restaurant.defaultLocale}
          timeZone={restaurant.timezone}
          dinerPublicUrl={loadEnv('console').DINER_PUBLIC_URL}
        />
      </div>
      <AllergenMatrixEditor
        initial={matrix}
        restaurantId={rid}
        defaultLocale={restaurant.defaultLocale}
      />
    </div>
  );
}
