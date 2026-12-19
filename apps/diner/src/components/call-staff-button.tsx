'use client';

import { useTranslations } from 'next-intl';
import { type ComponentType, useEffect, useState } from 'react';

import { cn } from '@radd/ui';

import { type CallStaffSheetProps } from '@/components/call-staff-sheet';
import { callsHeadline, callStore, useCalls } from '@/lib/call-store';

/** The sheet and its calls come only when the diner first asks (ADR-061). */
const loadSheet = () => import('./call-staff-sheet');

/**
 * **Call staff** in the menu header at a table (P4-T11, ADR-065): the waiter, water, the bill or
 * help with an allergy, without joining the table. The button says how this phone's calls stand
 * ("Call staff", "Staff called", "On the way"); the sheet with the choices loads on the first tap.
 * The Table sheet and the dish sheet's allergen footer ask for it through `callStore`.
 */
export function CallStaffButton({
  apiUrl,
  qrToken,
  restaurantId,
  className,
}: {
  apiUrl: string;
  qrToken: string;
  restaurantId: string;
  className?: string;
}) {
  const t = useTranslations('calls');
  const { calls, asks } = useCalls();
  const [Sheet, setSheet] = useState<ComponentType<CallStaffSheetProps> | null>(null);
  const [open, setOpen] = useState(false);
  const [seenAsks, setSeenAsks] = useState(asks);

  // Something else on the page asked for the sheet (set while rendering, as for a prop).
  if (asks !== seenAsks) {
    setSeenAsks(asks);
    setOpen(true);
  }

  useEffect(() => {
    if (!open || Sheet) return;
    let gone = false;
    loadSheet()
      .then((module) => {
        if (!gone) setSheet(() => module.CallStaffSheet);
      })
      .catch(() => {
        // Offline: calling needs the connection anyway; the next tap tries again.
        if (!gone) setOpen(false);
      });
    return () => {
      gone = true;
    };
  }, [open, Sheet]);

  // Leaving the table's page forgets its calls.
  useEffect(
    () => () => {
      callStore.clear();
    },
    [],
  );

  const headline = callsHeadline(calls);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        data-testid="call-staff"
        data-call-staff
        data-calls={headline ?? 'none'}
        onClick={() => {
          setOpen(true);
        }}
        className={cn(
          'min-h-11 rounded-chip border border-line px-3 text-small font-semibold text-ink',
          className,
          headline === 'onTheWay' && 'border-transparent bg-info text-white',
        )}
      >
        {headline === 'onTheWay'
          ? t('onTheWay')
          : headline === 'sent'
            ? t('staffCalled')
            : t('button')}
      </button>
      {Sheet ? (
        <Sheet
          apiUrl={apiUrl}
          qrToken={qrToken}
          restaurantId={restaurantId}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}
