import { type Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { MenuMessage } from '@/components/menu-message';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('offline');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/**
 * Where the phone lands with no connection. A placeholder: P3-T06's service worker serves it and
 * shows the last menu saved on the phone instead.
 */
export default async function OfflinePage() {
  const t = await getTranslations('offline');
  return <MenuMessage title={t('title')} body={t('body')} testId="offline" />;
}
