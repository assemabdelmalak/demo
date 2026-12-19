import { getLocale, getTranslations } from 'next-intl/server';

import { type UiLocale } from '@radd/shared/i18n';
import { SheetTitle, ThemeProvider } from '@radd/ui';

import { DishDetails } from '@/components/dish-details';
import { DishSheet } from '@/components/dish-sheet';
import { loadDish } from '@/lib/dish-data.server';

/** Read on every visit, like the menu underneath (ADR-049). */
export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ slug: string; dishId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * A dish opened from the menu (P3-T04.a, ADR-052): the same address as the dish's page, caught
 * on the way so the dish shows in a sheet over the menu instead. A reload or a shared link opens
 * the page itself (`/r/[slug]/d/[dishId]`).
 */
export default async function DishSheetPage({ params, searchParams }: Props) {
  const { slug, dishId } = await params;
  // Opened from one of one's own drafts ("Change", P4-T05.b): the sheet changes that line.
  const { item } = await searchParams;
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('menu');
  const page = await loadDish(slug, dishId, locale);

  if (!page) {
    // The menu changed under the diner since it loaded: say so in the sheet, over the old menu.
    return (
      <DishSheet dishId={dishId} closeLabel={t('dish.close')}>
        <div className="flex flex-col gap-2 pb-4" data-testid="dish-gone">
          <SheetTitle>{t('dishGone.title')}</SheetTitle>
          <p className="text-body text-muted">{t('dishGone.body')}</p>
        </div>
      </DishSheet>
    );
  }

  return (
    <ThemeProvider theme={page.theme}>
      <DishSheet dishId={dishId} closeLabel={t('dish.close')}>
        <DishDetails
          data={page}
          locale={locale}
          title={<SheetTitle>{page.detail.dish.name}</SheetTitle>}
          editItemId={typeof item === 'string' ? item : null}
        />
      </DishSheet>
    </ThemeProvider>
  );
}
