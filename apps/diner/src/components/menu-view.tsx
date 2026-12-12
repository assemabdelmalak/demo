import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { type MenuSnapshot, type OpenStatus } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Price, ThemeProvider } from '@radd/ui';

import { LanguageSwitch } from '@/components/language-switch';
import { RateDisclosure } from '@/components/rate-disclosure';
import { previewMenu } from '@/lib/preview';
import { statusParts } from '@/lib/status-line';

/**
 * The first server-rendered menu (P3-T01.b): the restaurant's name and status, links to each
 * category, and every dish with its price, linked to its own page. Plain on purpose: the real
 * layout, photos, theme and availability arrive with P3-T02 and P3-T09. Works with no JavaScript.
 */
export async function MenuView({
  snapshot,
  locale,
  openStatus,
  lbpRate,
  tableLabel,
}: {
  snapshot: MenuSnapshot;
  locale: UiLocale;
  openStatus: OpenStatus | null;
  /** The live rate for the second price line, or null to show base prices alone (ADR-051). */
  lbpRate: number | null;
  tableLabel?: string;
}) {
  const t = await getTranslations('menu');
  const tAllergens = await getTranslations('allergens');
  const menu = previewMenu(snapshot, locale, lbpRate);
  const slug = snapshot.restaurant.slug;
  const status = statusParts(openStatus, tableLabel)
    .map((part) =>
      'values' in part ? t(`status.${part.key}`, part.values) : t(`status.${part.key}`),
    )
    .join(' · ');

  return (
    <ThemeProvider className="min-h-dvh bg-surface text-ink">
      <header className="flex items-center justify-end gap-3 px-4 py-3">
        <LanguageSwitch />
      </header>
      <main className="mx-auto flex max-w-md flex-col gap-6 px-4 pb-10 pt-2">
        <div className="flex flex-col gap-1">
          <h1 className="text-display font-semibold">{menu.restaurantName}</h1>
          {status ? (
            <p className="text-small text-muted" data-testid="menu-status">
              {status}
            </p>
          ) : null}
        </div>
        {menu.sections.length === 0 ? <p className="text-body">{t('empty')}</p> : null}
        {menu.sections.length > 1 ? (
          <nav aria-label={t('categories')}>
            <ul className="flex flex-wrap gap-2">
              {menu.sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#category-${section.id}`}
                    className="inline-flex min-h-11 items-center rounded-chip border border-line px-3 text-small font-semibold"
                  >
                    {section.name}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <p className="text-small text-muted">{tAllergens('footer')}</p>
        <RateDisclosure disclosure={menu.rateDisclosure} />
        {menu.sections.map((section) => (
          <section
            key={section.id}
            id={`category-${section.id}`}
            aria-labelledby={`category-title-${section.id}`}
            className="flex scroll-mt-4 flex-col gap-4"
          >
            <div>
              <h2 id={`category-title-${section.id}`} className="text-title font-semibold">
                {section.name}
              </h2>
              {section.description ? (
                <p className="text-small text-muted">{section.description}</p>
              ) : null}
            </div>
            <ul className="flex flex-col divide-y divide-line border-y border-line">
              {section.dishes.map((dish) => (
                <li key={dish.id} className="flex flex-col gap-2 py-3" data-testid="menu-dish">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-dish font-semibold">
                        <Link
                          href={`/r/${slug}/d/${dish.id}`}
                          className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
                        >
                          {dish.name}
                        </Link>
                      </h3>
                      {dish.description ? (
                        <p className="text-small text-muted">{dish.description}</p>
                      ) : null}
                    </div>
                    {dish.prices.length === 1 && dish.prices[0]?.label === null ? (
                      <Price
                        primary={dish.prices[0].primary}
                        secondary={dish.prices[0].secondary}
                      />
                    ) : null}
                  </div>
                  {dish.prices.length > 1 || dish.prices[0]?.label ? (
                    <ul className="flex flex-col gap-1 text-small">
                      {dish.prices.map((price) => (
                        <li key={price.label} className="flex justify-between gap-3">
                          <span>{price.label}</span>
                          <Price primary={price.primary} secondary={price.secondary} />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
    </ThemeProvider>
  );
}
