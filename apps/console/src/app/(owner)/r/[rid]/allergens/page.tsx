import { getTranslations } from 'next-intl/server';

import { AllergenMatrixEditor } from '@/components/allergens/allergen-matrix';
import { loadAllergenMatrix } from '@/lib/allergens.server';
import { pageMetadata } from '@/lib/metadata';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('nav.allergens');

/**
 * The allergen matrix (P2-T07.b, ALLERGEN_SAFETY §3.8): every dish against the 14 allergens, to
 * set and confirm them in one place. Owners and managers reach it (`allergens.edit`); the API
 * checks every change, and confirming needs `allergens.confirm`.
 */
export default async function AllergensPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [matrix, restaurant, t] = await Promise.all([
    loadAllergenMatrix(rid),
    requireRestaurant(rid),
    getTranslations(),
  ]);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.allergens')}</h1>
        <p className="text-body text-muted">{t('allergens.matrix.intro')}</p>
      </header>
      <AllergenMatrixEditor
        initial={matrix}
        restaurantId={rid}
        defaultLocale={restaurant.defaultLocale}
      />
    </div>
  );
}
