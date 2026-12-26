'use client';

import { useTranslations } from 'next-intl';

import { buttonVariants } from '@radd/ui';

import { billPrintUrl } from '@/lib/table-bill';

/**
 * **Print bill** (P5-T04.b, ADR-073, UX §7): the whole bill as a PDF in a tab of its own, where the
 * browser prints it. A link rather than a download, so no pop-up blocker stops it.
 */
export function PrintBill(props: {
  apiUrl: string;
  restaurantId: string;
  sessionId: string;
  pinSession: boolean;
}) {
  const t = useTranslations('floor.bill');
  return (
    <a
      href={billPrintUrl(props)}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="print-bill"
      className={buttonVariants({ size: 'sm', variant: 'secondary', className: 'self-start' })}
    >
      {t('print')}
    </a>
  );
}
