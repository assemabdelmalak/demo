'use client';

import { useTranslations } from 'next-intl';

import { Button } from '@radd/ui';

import { callStore } from '@/lib/call-store';
import { useSeat } from '@/lib/seat';

/**
 * **Call staff** in a dish's allergen footer (ALLERGEN_SAFETY §4, ADR-052; P4-T11, ADR-065): at
 * a table, asks staff for allergy help at once and shows how the call stands. Nowhere else (a dish
 * page on its own, the owner's preview): there is no table to send anyone to.
 */
export function AllergyCallButton() {
  const t = useTranslations('calls');
  const { seat } = useSeat();
  if (seat.kind !== 'table') return null;
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className="self-start"
      data-testid="allergy-call-staff"
      data-call-staff
      onClick={() => {
        callStore.request('allergy_help');
      }}
    >
      {t('allergyButton')}
    </Button>
  );
}
