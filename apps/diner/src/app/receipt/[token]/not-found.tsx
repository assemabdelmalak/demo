import { getTranslations } from 'next-intl/server';

import { MenuMessage } from '@/components/menu-message';

/** A link that opens no receipt: changed, made up, or past its 30 days. One page for all of them. */
export default async function ReceiptGone() {
  const t = await getTranslations('receipt.gone');
  return <MenuMessage title={t('title')} body={t('body')} testId="receipt-gone" />;
}
