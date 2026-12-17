import { getTranslations } from 'next-intl/server';

import { MenuMessage } from '@/components/menu-message';

/** An unknown link, or a restaurant that is suspended or has nothing published (UX §6.8). */
export default async function MenuUnavailable() {
  const t = await getTranslations('menu.unavailable');
  return <MenuMessage title={t('title')} body={t('body')} testId="menu-unavailable" />;
}
