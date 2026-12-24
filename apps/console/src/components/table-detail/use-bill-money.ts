'use client';

import { useLocale } from 'next-intl';

import { formatMoney, formatPrice } from '@radd/shared';

import { type StaffBill, type StaffBillPerson } from '@/lib/table-bill';

/** Amounts of one bill, in its own currencies and at its own rate. */
export function useBillMoney(bill: Pick<StaffBill, 'money'>) {
  const locale = useLocale() === 'ar' ? 'ar' : 'en';
  const { money } = bill;
  const display = {
    base: money.currency,
    showSecondary: money.showSecondary,
    rounding: { step: money.lbpRoundingStep, mode: money.lbpRoundingMode },
  };
  return {
    /** One amount in the bill's currency. */
    base: (minor: number) => formatMoney(minor, money.currency, locale),
    /** Cash in its own currency. */
    cash: (minor: number, currency: StaffBill['money']['currency']) =>
      formatMoney(minor, currency, locale),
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
