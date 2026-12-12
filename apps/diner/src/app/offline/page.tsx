import { type Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { MenuMessage } from '@/components/menu-message';
import { SavedMenusList } from '@/components/saved-menus-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('offline');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/**
 * Where the phone lands with no connection and no saved copy of the address (P3-T06, ADR-055):
 * the service worker keeps this page from its install and serves it in the address's place. It
 * lists the menus saved on the phone, which open from the phone, and offers to try again.
 */
export default async function OfflinePage() {
  const t = await getTranslations('offline');
  return (
    <MenuMessage title={t('title')} body={t('body')} testId="offline">
      <SavedMenusList />
    </MenuMessage>
  );
}
