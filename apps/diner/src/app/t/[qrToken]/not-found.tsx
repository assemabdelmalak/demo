import { getTranslations } from 'next-intl/server';

import { MenuMessage } from '@/components/menu-message';

/**
 * A printed code that leads nowhere: unknown, regenerated, deleted, or its table switched off.
 * One page for all of them (UX §6.8), so whoever guesses codes learns nothing (ADR-049).
 */
export default async function QrInactive() {
  const t = await getTranslations('menu.qrInactive');
  return <MenuMessage title={t('title')} body={t('body')} testId="qr-inactive" />;
}
