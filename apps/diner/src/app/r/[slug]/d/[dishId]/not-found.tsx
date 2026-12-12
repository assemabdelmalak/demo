import { getTranslations } from 'next-intl/server';

import { BackToMenuLink } from '@/components/back-to-menu-link';
import { MenuMessage } from '@/components/menu-message';

/** A dish link from an older menu, or a restaurant no longer available (UX §6.8). */
export default async function DishGone() {
  const t = await getTranslations('menu.dishGone');
  return (
    <MenuMessage title={t('title')} body={t('body')} testId="dish-gone">
      <BackToMenuLink label={t('back')} />
    </MenuMessage>
  );
}
