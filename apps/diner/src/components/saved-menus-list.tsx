'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { formatSavedTime } from '@/components/offline-banner';
import {
  isRequestedPath,
  PAGES_CACHE,
  parseSavedMenus,
  SAVED_MENUS_KEY,
  type SavedMenu,
} from '@/lib/saved-menus';

async function readSavedMenus(): Promise<SavedMenu[]> {
  if (!('caches' in window)) return [];
  try {
    const pages = await caches.open(PAGES_CACHE);
    const index = await pages.match(SAVED_MENUS_KEY);
    return index ? parseSavedMenus(await index.text()).menus : [];
  } catch {
    return [];
  }
}

/**
 * On the offline page (P3-T06): the menus saved on this phone, newest first, each a plain link to
 * its saved copy, and "Try again", which goes back to the address the phone asked for (the service
 * worker writes it on `<html data-requested>`). Plain links, so each opens as a whole page, which
 * the service worker answers from the phone while it is offline.
 */
export function SavedMenusList() {
  const t = useTranslations('offline');
  const locale = useLocale();
  const [menus, setMenus] = useState<SavedMenu[] | null>(null);

  useEffect(() => {
    let disposed = false;
    void readSavedMenus().then((found) => {
      if (!disposed) setMenus(found);
    });
    return () => {
      disposed = true;
    };
  }, []);

  const retry = () => {
    const requested = document.documentElement.dataset.requested;
    if (isRequestedPath(requested)) window.location.assign(requested);
    else window.location.reload();
  };

  return (
    <>
      <button
        type="button"
        onClick={retry}
        className="inline-flex min-h-11 items-center self-start rounded-button bg-primary px-4 text-small font-semibold text-on-primary"
        data-testid="offline-retry"
      >
        {t('retry')}
      </button>
      {menus === null ? null : menus.length === 0 ? (
        <p className="text-small text-muted" data-testid="offline-none">
          {t('none')}
        </p>
      ) : (
        <section aria-labelledby="offline-saved" className="flex flex-col gap-2">
          <h2 id="offline-saved" className="text-body font-semibold">
            {t('saved')}
          </h2>
          <ul className="flex flex-col divide-y divide-line border-y border-line">
            {menus.map((menu) => (
              <li key={menu.restaurantId}>
                <a
                  href={menu.menuUrl}
                  className="flex min-h-11 flex-col justify-center py-2"
                  data-testid="offline-saved-menu"
                >
                  <span className="font-semibold">{menu.name}</span>
                  <span className="text-small text-muted">
                    {t('savedAt', { time: formatSavedTime(menu.savedAt, locale) })}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
