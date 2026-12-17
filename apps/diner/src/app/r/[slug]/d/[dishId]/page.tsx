import { type Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { type UiLocale } from '@radd/shared/i18n';
import { ThemeProvider } from '@radd/ui';

import { DishDetails } from '@/components/dish-details';
import { LanguageSwitch } from '@/components/language-switch';
import { loadDish } from '@/lib/dish-data.server';

/** Read on every visit, like the menu it belongs to (ADR-049). */
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string; dishId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, dishId } = await params;
  const page = await loadDish(slug, dishId, (await getLocale()) as UiLocale);
  return page ? { title: `${page.detail.dish.name} · ${page.restaurantName}` } : {};
}

/**
 * One dish on a page of its own (P3-T01.b, P3-T04.a): what a shared link or a reload opens, and
 * what a dish row leads to with no JavaScript. With JavaScript, a tap on the row opens the same
 * content in a sheet over the menu instead (`@sheet`).
 */
export default async function DishPage({ params }: Props) {
  const { slug, dishId } = await params;
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('menu');
  const page = await loadDish(slug, dishId, locale);
  if (!page) notFound();

  return (
    <ThemeProvider theme={page.theme} className="min-h-dvh bg-surface text-ink">
      <header className="mx-auto flex max-w-md items-center justify-between gap-3 px-4 py-3">
        <Link
          href={`/r/${slug}`}
          className="inline-flex min-h-11 items-center text-small font-semibold underline-offset-4 hover:underline"
        >
          {t('dish.back')}
        </Link>
        <LanguageSwitch />
      </header>
      <main className="mx-auto max-w-md px-4 pb-6 pt-2">
        <DishDetails
          data={page}
          locale={locale}
          title={<h1 className="text-title font-semibold">{page.detail.dish.name}</h1>}
        />
      </main>
    </ThemeProvider>
  );
}
