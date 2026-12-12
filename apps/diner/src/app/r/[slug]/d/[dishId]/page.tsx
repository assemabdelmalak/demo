import { type Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { type UiLocale } from '@radd/shared/i18n';
import { Price, ThemeProvider } from '@radd/ui';

import { DishAllergens } from '@/components/dish-allergens';
import { LanguageSwitch } from '@/components/language-switch';
import { getRestaurant, getSnapshot, MenuRetryError } from '@/lib/menu-data.server';
import { findDish, pickText } from '@/lib/preview';

/** Read on every visit, like the menu it belongs to (ADR-049). */
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string; dishId: string }> };

/** The dish at the current version, or why there is none. */
async function load(slug: string, dishId: string, locale: UiLocale) {
  const found = await getRestaurant(slug);
  if (found.kind !== 'ok') return null;
  const { restaurant, menuVersion } = found.value;
  const loaded = await getSnapshot(restaurant.id, menuVersion);
  if (loaded.kind === 'retry') throw new MenuRetryError();
  if (loaded.kind === 'unavailable') return null;
  const dish = findDish(loaded.snapshot, dishId, locale);
  if (!dish) return null;
  return {
    dish,
    restaurantName: pickText(restaurant.name, locale, restaurant.defaultLocale),
    timeZone: restaurant.timezone,
  };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, dishId } = await params;
  const page = await load(slug, dishId, (await getLocale()) as UiLocale);
  return page ? { title: `${page.dish.name} · ${page.restaurantName}` } : {};
}

/**
 * One dish on a page of its own (P3-T01.b): what a dish row links to, so it works with no
 * JavaScript. P3-T04 opens the same content in a sheet over the menu.
 */
export default async function DishPage({ params }: Props) {
  const { slug, dishId } = await params;
  const locale = (await getLocale()) as UiLocale;
  const t = await getTranslations('menu');
  const tAllergens = await getTranslations('allergens');
  const page = await load(slug, dishId, locale);
  if (!page) notFound();
  const { dish, restaurantName, timeZone } = page;
  const single = dish.prices.length === 1 && dish.prices[0]?.label === null ? dish.prices[0] : null;

  return (
    <ThemeProvider className="min-h-dvh bg-surface text-ink">
      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <Link
          href={`/r/${slug}`}
          className="inline-flex min-h-11 items-center text-small font-semibold underline-offset-4 hover:underline"
        >
          {t('dish.back')}
        </Link>
        <LanguageSwitch />
      </header>
      <main className="mx-auto flex max-w-md flex-col gap-4 px-4 pb-10 pt-2">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-title font-semibold">{dish.name}</h1>
          {single ? <Price primary={single.amount} /> : null}
        </div>
        {dish.description ? <p className="text-body text-muted">{dish.description}</p> : null}
        {single ? null : (
          <section aria-labelledby="dish-sizes" className="flex flex-col gap-1">
            <h2 id="dish-sizes" className="text-small font-semibold">
              {t('dish.sizes')}
            </h2>
            <ul className="flex flex-col gap-1 text-small">
              {dish.prices.map((price) => (
                <li key={price.label} className="flex justify-between gap-3">
                  <span>{price.label}</span>
                  <Price primary={price.amount} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <DishAllergens
          dish={dish}
          locale={locale}
          restaurantName={restaurantName}
          timeZone={timeZone}
        />
        <p className="text-small text-muted">{tAllergens('footer')}</p>
      </main>
    </ThemeProvider>
  );
}
