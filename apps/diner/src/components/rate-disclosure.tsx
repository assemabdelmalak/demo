import { getTranslations } from 'next-intl/server';

import { type RateDisclosure as Disclosure } from '@/lib/preview';

/**
 * The rate behind the second price line (UX §6.2, ADR-051): "Prices in USD. LBP at 89,500 per $1,
 * set by the restaurant." Shown wherever pounds or dollars appear under a price, never without.
 */
export async function RateDisclosure({ disclosure }: { disclosure: Disclosure | null }) {
  if (!disclosure) return null;
  const t = await getTranslations('menu.rate');
  return (
    <p className="text-small text-muted" data-testid="rate-disclosure">
      {t(disclosure.base === 'USD' ? 'usd' : 'lbp', { rate: disclosure.rate })}
    </p>
  );
}
