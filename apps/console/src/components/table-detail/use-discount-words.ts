'use client';

import { useLocale, useTranslations } from 'next-intl';

import { type BillMoney } from './use-bill-money';

import { type BillDiscount, type DiscountDraft } from '@/lib/bill-changes';
import { localized } from '@/lib/floor';
import { bpsToPercent } from '@/lib/numbers';
import { personName, type TableDetail } from '@/lib/table-detail';

/** A discount in words: "10% off Falafel · Rami", "$2.00 off the whole bill". */
export function useDiscountWords(detail: TableDetail, money: BillMoney) {
  const t = useTranslations('floor.bill');
  const locale = useLocale();
  const person = (id: string | null) => (id ? personName(detail, id) : '') || t('someone');
  const target = ({ scope, targetId }: Pick<DiscountDraft, 'scope' | 'targetId'>): string => {
    if (scope === 'bill') return t('discounts.wholeBill');
    if (scope === 'participant') return t('discounts.person', { name: person(targetId) });
    const item = detail.items.find((line) => line.id === targetId);
    // The bill can be a moment ahead of the table's detail.
    return item
      ? t('discounts.dish', {
          name: localized(item.name, locale),
          person: person(item.participantId),
        })
      : t('dish');
  };
  const amount = ({ type, value }: Pick<BillDiscount, 'type' | 'value'>): string =>
    type === 'percent' ? `${bpsToPercent(value)}%` : money.base(value);
  return {
    target,
    amount,
    whole: (discount: BillDiscount) =>
      t('discounts.off', { amount: amount(discount), target: target(discount) }),
  };
}
