import { type ReactNode } from 'react';

import { LiveMenuFor } from '@/components/live-menu-for';
import { OfflineBanner } from '@/components/offline-banner';
import { dinersOrder } from '@/lib/dish-cta';
import { getTable } from '@/lib/menu-data.server';

/** Whether diners order from this table's page; no when it cannot be looked up. */
async function ordersFromPhone(qrToken: string): Promise<boolean> {
  try {
    const table = await getTable(qrToken);
    return table.kind === 'ok' && dinersOrder(table.value.orderingMode);
  } catch {
    return false;
  }
}

/**
 * The page and its live connection (P3-T09). Next places a segment's not-found and error pages
 * around its layout's children, so with a layout here the page's `notFound()` shows this segment's
 * own words rather than the root not-found page. The connection sits beside the page, so it stays
 * open while a dish sheet opens over the menu. The offline banner (P3-T06) sits above the page.
 */
export default async function Segment({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ qrToken: string }>;
}) {
  const { qrToken } = await params;
  return (
    <>
      <OfflineBanner ordering={await ordersFromPhone(qrToken)} />
      {children}
      <LiveMenuFor qrToken={qrToken} />
    </>
  );
}
