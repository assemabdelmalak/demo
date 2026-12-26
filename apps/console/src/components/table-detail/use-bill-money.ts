'use client';

import { useLocale } from 'next-intl';

import { formatMoney, formatPrice } from '@radd/shared';

import { type StaffBill, type StaffBillPerson } from '@/lib/table-bill';

/** Amounts of one bill, in its own currencies and at its own rate. */
export function useBillMoney(bill: Pick<StaffBill, 'money'>) {
  const locale = useLocale() === 'ar' ? 'ar' : 'en';
  const { money } = bill;
  // After an Arabic word a digit pulls the dollar sign to its other side ("20.00$"): keep each
  // amount's own order wherever it lands in a sentence.
  const own = (amount: string) => (locale === 'ar' ? `\u2068${amount}\u2069` : amount);
  const display = {
    base: money.currency,
    showSecondary: money.showSecondary,
    rounding: { step: money.lbpRoundingStep, mode: money.lbpRoundingMode },
  };
  return {
    /** One amount in the bill's currency. */
    base: (minor: number) => own(formatMoney(minor, money.currency, locale)),
    /** Cash in its own currency. */
    cash: (minor: number, currency: StaffBill['money']['currency']) =>
      own(formatMoney(minor, currency, locale)),
    /** An amount the API gave in both currencies. */
    both: ({ totalMinor, secondary }: Pick<StaffBillPerson, 'totalMinor' | 'secondary'>) => ({
      primary: formatMoney(totalMinor, money.currency, locale),
      secondary: secondary ? formatMoney(secondary.minor, secondary.currency, locale) : null,
    }),
    /** What is left or typed, with the other currency under it as the bill would show it. */
    price: (minor: number) => formatPrice(minor, display, money.lbpRate, locale),
  };
}

export type BillMoney = ReturnType<typeof useBillMoney>;
