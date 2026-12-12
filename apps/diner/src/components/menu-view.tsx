import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';
import { type MenuSnapshot, type OpenStatus, snapshotMenuLayout } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Price, ThemeProvider } from '@radd/ui';

import { CategoryTabs } from '@/components/category-tabs';
import { MenuHeader } from '@/components/menu-header';
import { RateDisclosure } from '@/components/rate-disclosure';
import { menuImage } from '@/lib/images';
import { languageOptions, menuPageView } from '@/lib/menu-page';
import { previewMenu } from '@/lib/preview';
import { statusParts } from '@/lib/status-line';

/**
 * The diner's menu page (UX §6.1–6.2, ADR-050): the restaurant's theme, the header with its cover
 * and logo, the status line, the sticky category tabs, and the categories in the owner's layout
 * (one list, or one category at a time named by `?c=`). Server-rendered, so it works with no
 * JavaScript. The dish rows and the footer are still the plain ones of P3-T01.b; P3-T02.c gives
 * them photos, tags, the "not available today" state and the real footer.
 */
export async function MenuView({
  snapshot,
  locale,
  openStatus,
  lbpRate,
  tableLabel,
  path,
  category,
}: {
  snapshot: MenuSnapshot;
  locale: UiLocale;
  openStatus: OpenStatus | null;
  /** The live rate for the second price line, or null to show base prices alone (ADR-051). */
  lbpRate: number | null;
  tableLabel?: string;
  /** The page's own path (`/t/…` or `/r/…`), for the category addresses. */
  path: string;
  /** `?c=` from the address: the category to show when the layout is one at a time. */
  category?: string | string[];
}) {
  const t = await getTranslations('menu');
  const tAllergens = await getTranslations('allergens');
  const menu = previewMenu(snapshot, locale, lbpRate);
  const page = menuPageView(menu.sections, snapshotMenuLayout(snapshot), category);
  const { restaurant } = snapshot;
  const cdnUrl = loadPublicEnv('diner').NEXT_PUBLIC_CDN_URL;
  const status = statusParts(openStatus, tableLabel)
    .map((part) =>
      'values' in part ? t(`status.${part.key}`, part.values) : t(`status.${part.key}`),
    )
    .join(' · ');

  return (
    <ThemeProvider theme={restaurant.theme} className="min-h-dvh bg-surface text-ink">
      <div className="mx-auto max-w-md" data-layout={page.layout}>
        <MenuHeader
          name={menu.restaurantName}
          status={status}
          cover={menuImage(restaurant.cover, cdnUrl)}
          logo={menuImage(restaurant.logo, cdnUrl)}
          languages={languageOptions(restaurant.locales, locale)}
        />
        {/* A direct child of the page's column, so the tabs stay stuck for the whole menu. */}
        {menu.sections.length > 1 ? (
          <CategoryTabs
            tabs={menu.sections.map(({ id, name }) => ({ id, name }))}
            layout={page.layout}
            activeId={page.activeId}
            path={path}
            label={t('categories')}
          />
        ) : null}
        <main className="flex flex-col gap-6 px-4 pb-10 pt-4">
          {menu.sections.length === 0 ? <p className="text-body">{t('empty')}</p> : null}
          <p className="text-small text-muted">{tAllergens('footer')}</p>
          <RateDisclosure disclosure={menu.rateDisclosure} />
          {page.shown.map((section) => (
            <section
              key={section.id}
              id={`category-${section.id}`}
              aria-labelledby={`category-title-${section.id}`}
              className="flex scroll-mt-16 flex-col gap-4"
              data-testid="menu-category"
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
                            href={`/r/${restaurant.slug}/d/${dish.id}`}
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
      </div>
    </ThemeProvider>
  );
}
