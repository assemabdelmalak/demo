import { getTranslations } from 'next-intl/server';

import { loadEnv } from '@radd/config/env';
import { Alert } from '@radd/ui';

import { FirstMenu } from '@/components/import/first-menu';
import { RestaurantSettings } from '@/components/settings/restaurant-settings';
import { menuLinkBase } from '@/lib/menu-link';
import { menuIsEmpty } from '@/lib/menu.server';
import { pageMetadata } from '@/lib/metadata';
import { SETTINGS_SECTIONS } from '@/lib/restaurant-settings';
import { requireRestaurant } from '@/lib/restaurant.server';

export const generateMetadata = () => pageMetadata('nav.settings');

/**
 * Restaurant settings (P2-T01.c): profile, logo and cover (P2-T02.c), opening hours, languages,
 * currency and charges, the exchange rate, ordering, the menu layout (P3-T02.a) and theme.
 * Owners and managers may change all of it (`restaurant.update`; uploading needs
 * `assets.manage`, which both have).
 */
export default async function SettingsPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [restaurant, empty, t] = await Promise.all([
    requireRestaurant(rid),
    menuIsEmpty(rid),
    getTranslations(),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.settings')}</h1>
        <p className="text-body text-muted">{t('settings.intro')}</p>
      </header>
      {empty ? <FirstMenu restaurantId={restaurant.id} /> : null}
      <Alert tone="info">{t('settings.publishNote')}</Alert>
      <nav aria-label={t('settings.sectionsNav')}>
        <ul className="flex flex-wrap gap-2">
          {SETTINGS_SECTIONS.map((section) => (
            <li key={section}>
              <a
                href={`#${section}`}
                className="inline-flex min-h-11 items-center rounded-chip border border-border px-3 text-small font-semibold hover:bg-muted/40"
              >
                {t(`settings.sections.${section}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <RestaurantSettings
        initial={restaurant}
        menuLinkBase={menuLinkBase(loadEnv('console').DINER_PUBLIC_URL)}
      />
    </div>
  );
}
