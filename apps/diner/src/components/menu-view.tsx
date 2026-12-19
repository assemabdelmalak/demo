import { getTranslations } from 'next-intl/server';
import { type ReactNode } from 'react';

import { loadPublicEnv } from '@radd/config/env';
import { type MenuSnapshotContent, type OpenStatus, snapshotMenuLayout } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { ThemeProvider } from '@radd/ui';

import { CallStaffButton } from '@/components/call-staff-button';
import { CategoryTabs } from '@/components/category-tabs';
import { ClosedCategory } from '@/components/closed-category';
import { DishAllergens } from '@/components/dish-allergens';
import { DishRow } from '@/components/dish-row';
import { MenuAnalytics } from '@/components/menu-analytics';
import { MenuFooter } from '@/components/menu-footer';
import { MenuHeader } from '@/components/menu-header';
import { MenuSearchArea, MenuSearchControl, MenuSearchProvider } from '@/components/menu-search';
import { SaveForOffline } from '@/components/save-for-offline';
import { menuImage } from '@/lib/images';
import { dishState, type MenuAvailability } from '@/lib/menu-availability';
import { initialMenuFilters, menuFilterOptions } from '@/lib/menu-filters';
import { categoryHref, languageOptions, menuPageView } from '@/lib/menu-page';
import { menuSearchDishes } from '@/lib/menu-search';
import { previewMenu } from '@/lib/preview';
import { statusParts } from '@/lib/status-line';

/** Photos of the first rows load at once; the rest wait until they come near (ADR-050). */
const EAGER_PHOTOS = 6;
/**
 * With no cover, the first rows' photos are the first screen's largest pictures: they are asked
 * for first, ahead of the scripts (P3-T08, UX §10's "hero" rule).
 */
const FIRST_PHOTOS = 2;

/**
 * The diner's menu page (UX §6.1–6.2, ADR-050): the restaurant's theme, the header with its cover
 * and logo, the status line, the sticky category tabs, the categories in the owner's layout (one
 * list, or one category at a time named by `?c=`), the dish rows with what cannot be ordered now,
 * and the footer. Server-rendered, so it works with no JavaScript.
 *
 * The owner's preview (`preview`) is the same page over the draft, with its banner above the
 * menu, dish names that are not links (a draft dish has no page yet) and, folded under each row,
 * the dish's allergen section as the dish sheet shows it (ALLERGEN_SAFETY §4).
 *
 * `saveAs` (a diner's menu, never the preview) has the phone save this version of the menu for
 * when it is offline (P3-T06, ADR-055): the page, its category pages, every dish page and the two
 * notices the footer links to.
 *
 * A diner's menu reports the visit and what the diner does on it to menu analytics
 * (`MenuAnalytics`, P3-T07.b, ADR-056); the preview reports nothing.
 */
export async function MenuView({
  snapshot,
  locale,
  openStatus,
  lbpRate,
  availability,
  tableLabel,
  path,
  category,
  query,
  filterParams = {},
  preview,
  saveAs,
  table,
  call,
}: {
  snapshot: MenuSnapshotContent;
  locale: UiLocale;
  openStatus: OpenStatus | null;
  /** The live rate for the second price line, or null to show base prices alone (ADR-051). */
  lbpRate: number | null;
  /** What cannot be ordered now: the live answer, or the preview's schedules. */
  availability: MenuAvailability;
  tableLabel?: string;
  /** The page's own path (`/t/…`, `/r/…` or `/preview/…`), for the category addresses. */
  path: string;
  /** `?c=` from the address: the category to show when the layout is one at a time. */
  category?: string | string[];
  /** `?q=` from the address: a search sent with no JavaScript (P3-T05.a). */
  query?: string | string[];
  /** The address's filter parameters (`diet`, `avoid`, `max`, `spice`), sent the same way (P3-T05.b). */
  filterParams?: Record<string, string | string[] | undefined>;
  /** The preview's banner; its presence makes this the owner's preview. */
  preview?: { banner: ReactNode };
  /** The published version shown, for saving it on the phone; not for the preview. */
  saveAs?: { version: number };
  /** At a table, the joining part under the header (P4-T02.b); left out elsewhere. */
  table?: ReactNode;
  /** At a table, **Call staff** in the header (P4-T11, ADR-065): the table's code and the API. */
  call?: { qrToken: string; apiUrl: string };
}) {
  const t = await getTranslations('menu');
  const menu = previewMenu(snapshot, locale, lbpRate);
  const page = menuPageView(
    menu.sections,
    snapshotMenuLayout(snapshot),
    category,
    availability.closedCategoryIds,
  );
  const { restaurant } = snapshot;
  const publicEnv = loadPublicEnv('diner');
  const cdnUrl = publicEnv.NEXT_PUBLIC_CDN_URL;
  const status = statusParts(openStatus, tableLabel)
    .map((part) =>
      'values' in part ? t(`status.${part.key}`, part.values) : t(`status.${part.key}`),
    )
    .join(' · ');
  const searchDishes = menuSearchDishes({
    snapshot,
    menu,
    locale,
    availability,
    cdnUrl,
    preview: preview !== undefined,
  });
  const initialQuery = (Array.isArray(query) ? query[0] : query)?.slice(0, 100) ?? '';
  const filterOptions = menuFilterOptions(snapshot, searchDishes, locale);
  const initialFilters = initialMenuFilters(filterParams, filterOptions);
  // Counted down the page, across categories: the rows a diner sees first get their photos first.
  const eagerPhotos = new Set(
    page.shown
      .filter((section) => !availability.closedCategoryIds.has(section.id))
      .flatMap((section) => section.dishes)
      .filter((dish) => dish.image !== null)
      .slice(0, EAGER_PHOTOS)
      .map((dish) => dish.id),
  );
  const firstPhotos = new Set(restaurant.cover ? [] : [...eagerPhotos].slice(0, FIRST_PHOTOS));

  const saveUrls = saveAs
    ? [
        path,
        ...(page.layout === 'category'
          ? menu.sections.map((section) => categoryHref(page.layout, section.id, path))
          : []),
        ...menu.sections.flatMap((section) =>
          section.dishes.map((dish) => `/r/${restaurant.slug}/d/${dish.id}`),
        ),
        '/privacy',
        '/allergen-notice',
      ]
    : [];

  const content = (
    <ThemeProvider theme={restaurant.theme} className="min-h-dvh bg-surface text-ink">
      {saveAs && !preview ? (
        <SaveForOffline
          request={{
            restaurantId: restaurant.id,
            name: menu.restaurantName,
            version: saveAs.version,
            menuUrl: path,
            urls: saveUrls,
          }}
        />
      ) : null}
      <div className="mx-auto max-w-md" data-layout={page.layout}>
        {preview ? <div className="px-4 pt-3">{preview.banner}</div> : null}
        <MenuHeader
          name={menu.restaurantName}
          status={status}
          cover={menuImage(restaurant.cover, cdnUrl)}
          logo={menuImage(restaurant.logo, cdnUrl)}
          languages={languageOptions(restaurant.locales, locale)}
          {...(call
            ? {
                action: (onCover: boolean) => (
                  <CallStaffButton
                    apiUrl={call.apiUrl}
                    qrToken={call.qrToken}
                    restaurantId={restaurant.id}
                    className={onCover ? 'bg-surface' : undefined}
                  />
                ),
              }
            : {})}
        />
        {table ? <div className="px-4 pt-3">{table}</div> : null}
        <MenuSearchProvider
          dishes={searchDishes}
          initialQuery={initialQuery}
          initialFilters={initialFilters}
          filterOptions={filterOptions}
          path={path}
        >
          {/* A direct child of the page's column, so the tabs stay stuck for the whole menu. */}
          {menu.sections.length > 1 ? (
            <CategoryTabs
              tabs={menu.sections.map(({ id, name }) => ({ id, name }))}
              layout={page.layout}
              activeId={page.activeId}
              path={path}
              label={t('categories')}
              search={<MenuSearchControl />}
            />
          ) : searchDishes.length > 0 ? (
            // One category: no tabs, but the bar still holds the search.
            <div
              className="sticky top-0 z-10 flex items-center justify-end border-b border-line bg-surface"
              data-search-bar
            >
              <MenuSearchControl />
            </div>
          ) : null}
          <main className="flex flex-col gap-6 px-4 pb-6 pt-4">
            {menu.sections.length === 0 ? <p className="text-body">{t('empty')}</p> : null}
            <MenuSearchArea>
              {page.shown.map((section) => (
                <section
                  key={section.id}
                  id={`category-${section.id}`}
                  aria-labelledby={`category-title-${section.id}`}
                  className="flex flex-col gap-4"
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
                  {availability.closedCategoryIds.has(section.id) ? (
                    <ClosedCategory schedule={section.schedule} locale={locale} />
                  ) : (
                    <ul className="flex flex-col divide-y divide-line border-y border-line">
                      {section.dishes.map((dish) => (
                        <DishRow
                          key={dish.id}
                          dish={dish}
                          image={menuImage(dish.image, cdnUrl)}
                          state={dishState(dish.id, availability)}
                          href={preview ? null : `/r/${restaurant.slug}/d/${dish.id}`}
                          eager={eagerPhotos.has(dish.id)}
                          first={firstPhotos.has(dish.id)}
                        >
                          {preview ? (
                            // A draft dish has no sheet to open, so the preview keeps its allergen
                            // section under the row, folded, in the sheet's own words (P3-T04.b).
                            <details data-testid="preview-allergens">
                              <summary className="inline-flex min-h-11 cursor-pointer items-center text-small font-semibold underline-offset-4 hover:underline">
                                {t('previewAllergens')}
                              </summary>
                              <DishAllergens
                                dish={dish}
                                locale={locale}
                                restaurantName={menu.restaurantName}
                                timeZone={menu.timezone}
                                titled={false}
                              />
                            </details>
                          ) : null}
                        </DishRow>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </MenuSearchArea>
          </main>
        </MenuSearchProvider>
        <MenuFooter disclosure={menu.rateDisclosure} />
      </div>
    </ThemeProvider>
  );
  // The owner's preview is not a diner: it reports nothing (ADR-056).
  if (preview) return content;
  return (
    <MenuAnalytics
      restaurantId={restaurant.id}
      apiUrl={publicEnv.NEXT_PUBLIC_API_URL}
      locale={locale}
      scan={tableLabel !== undefined}
    >
      {content}
    </MenuAnalytics>
  );
}
