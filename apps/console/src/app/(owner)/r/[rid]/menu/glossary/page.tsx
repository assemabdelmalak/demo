import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { GlossaryEditor } from '@/components/translation/glossary-editor';
import { loadGlossary } from '@/lib/glossary.server';
import { pageMetadata } from '@/lib/metadata';
import { restaurantPath } from '@/lib/navigation';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('translation.glossary.title');

/**
 * The restaurant's own words for translations (P6-T04.b, ADR-079): how a dish or an ingredient is written in
 * each language, or that a name stays as it is. Owners and managers reach it; the API checks each save.
 */
export default async function GlossaryPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [glossary, restaurant, t] = await Promise.all([
    loadGlossary(rid),
    requireRestaurant(rid),
    getTranslations('translation.glossary'),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          href={`${restaurantPath(rid)}#translations`}
          className="inline-flex min-h-11 items-center gap-1.5 self-start text-small font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />
          {t('back')}
        </Link>
        <h1 className="text-title font-semibold">{t('title')}</h1>
        <p className="text-body text-muted">{t('intro')}</p>
      </header>
      <GlossaryEditor
        restaurantId={rid}
        initial={glossary}
        enabledLocales={restaurant.enabledLocales}
        defaultLocale={restaurant.defaultLocale}
      />
    </div>
  );
}
