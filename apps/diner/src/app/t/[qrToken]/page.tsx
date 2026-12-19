import { type Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { loadPublicEnv } from '@radd/config/env';
import { type UiLocale } from '@radd/shared/i18n';

import { MenuMessage } from '@/components/menu-message';
import { MenuView } from '@/components/menu-view';
import { TableJoin } from '@/components/table-join';
import { unorderableItemIds } from '@/lib/dish-order';
import { menuAvailability } from '@/lib/menu-availability';
import { getAvailability, getSnapshot, getTable, MenuRetryError } from '@/lib/menu-data.server';
import { pickText } from '@/lib/preview';

/** Read on every visit: the table, the open status and the current version (ADR-049). */
export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ qrToken: string }>;
  /**
   * `c`: the category shown when the menu is one category at a time (ADR-050); `q`: a search
   * sent with no JavaScript (P3-T05.a), and the filters (`diet`, `avoid`, `max`, `spice`, P3-T05.b)
   * sent the same way.
   */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { qrToken } = await params;
  const table = await getTable(qrToken);
  const locale = (await getLocale()) as UiLocale;
  // A table's code is not for search engines (next.config.ts also sends X-Robots-Tag).
  const robots = { index: false, follow: false };
  if (table.kind !== 'ok') return { robots };
  const { restaurant } = table.value;
  return {
    title: pickText(restaurant.name, locale, restaurant.defaultLocale),
    robots,
    // The restaurant's own menu is what goes on the home screen, not this table (P3-T06).
    manifest: `/r/${encodeURIComponent(restaurant.slug)}/manifest.webmanifest`,
  };
}

/**
 * A diner who scanned a table's code: the menu at once, no joining needed (UX §6.1), with the
 * table's pill and the join sheet under the header once ordering is on (P4-T02.b).
 */
export default async function TablePage({ params, searchParams }: Props) {
  const { qrToken } = await params;
  const { c, q, ...filterParams } = await searchParams;
  const table = await getTable(qrToken);
  if (table.kind === 'qr-inactive') notFound();
  if (table.kind === 'unavailable') {
    const t = await getTranslations('menu.unavailable');
    return <MenuMessage title={t('title')} body={t('body')} testId="menu-unavailable" />;
  }
  const { restaurant, menuVersion, openStatus } = table.value;
  const [loaded, availability] = await Promise.all([
    getSnapshot(restaurant.id, menuVersion),
    getAvailability(restaurant.id),
  ]);
  if (loaded.kind === 'retry') throw new MenuRetryError();
  if (loaded.kind === 'unavailable') {
    const t = await getTranslations('menu.unavailable');
    return <MenuMessage title={t('title')} body={t('body')} testId="menu-unavailable" />;
  }
  const live = menuAvailability(availability, loaded.snapshot);
  const lbpRate = availability?.lbpRate ?? null;
  return (
    <MenuView
      snapshot={loaded.snapshot}
      locale={(await getLocale()) as UiLocale}
      openStatus={openStatus}
      lbpRate={lbpRate}
      availability={live}
      path={`/t/${encodeURIComponent(qrToken)}`}
      category={c}
      query={q}
      filterParams={filterParams}
      tableLabel={table.value.table.label}
      saveAs={{ version: menuVersion }}
      call={{ qrToken, apiUrl: loadPublicEnv('diner').NEXT_PUBLIC_API_URL }}
      table={
        <TableJoin
          qrToken={qrToken}
          label={table.value.table.label}
          orderingMode={table.value.orderingMode}
          summary={table.value.session}
          apiUrl={loadPublicEnv('diner').NEXT_PUBLIC_API_URL}
          order={{
            restaurantId: restaurant.id,
            slug: restaurant.slug,
            currency: loaded.snapshot.restaurant.currency,
            lbpRate,
            defaultLocale: restaurant.defaultLocale,
            unavailableItemIds: unorderableItemIds(loaded.snapshot, live),
            unavailableOptionIds: [...live.soldOutOptionIds],
          }}
        />
      }
    />
  );
}
