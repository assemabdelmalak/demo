'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { DINER_CALL_TYPES, type DinerCallType } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import { Button, Sheet, SheetContent, SheetDescription, SheetTitle, StatusChip } from '@radd/ui';

import { menuEvents } from '@/lib/analytics.client';
import { CALL_POLL_MS, callStaff, readMyCalls } from '@/lib/call-staff';
import { callStore, useCalls } from '@/lib/call-store';
import { seatStore } from '@/lib/seat';

export interface CallStaffSheetProps {
  apiUrl: string;
  qrToken: string;
  restaurantId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Problem = { kind: 'limited'; seconds: number } | { kind: 'failed' } | null;

/**
 * "Call staff" (P4-T11, ADR-065; UX §8 `calls.*`): the waiter, water, the bill or help with an
 * allergy, and how this phone's calls stand ("Sent", then "On the way" once staff answer). Loaded
 * with `import()` when the diner first asks for it (ADR-061).
 *
 * While a call waits, the phone asks how it stands every few seconds; a phone at a table that
 * orders hears it live as well (the table feeds `callStore`). A phone that joined silently as
 * "Guest" by calling is told to the table's page, which then shows it at the table (ADR-065).
 *
 * "Request the bill" is a call only where the phone is not at the table; at the table it opens the
 * Table sheet's Bill tab, so there is one way to ask for the bill (P5-T02.b, ADR-070).
 */
export function CallStaffSheet({
  apiUrl,
  qrToken,
  restaurantId,
  open,
  onOpenChange,
}: CallStaffSheetProps) {
  const t = useTranslations('calls');
  const locale = useLocale() as UiLocale;
  const { calls, requested } = useCalls();
  const [busy, setBusy] = useState<DinerCallType | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [said, setSaid] = useState('');
  const busyRef = useRef(false);

  const call = async (type: DinerCallType) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(type);
    setProblem(null);
    const answer = await callStaff({ apiUrl, qrToken, locale }, type);
    busyRef.current = false;
    setBusy(null);
    if (answer.kind === 'limited') {
      setProblem({ kind: 'limited', seconds: answer.retryAfter });
      return;
    }
    if (answer.kind === 'failed') {
      setProblem({ kind: 'failed' });
      return;
    }
    callStore.upsert(answer.call);
    setSaid(t('sentSaid', { kind: t(`kind.${type}`) }));
    menuEvents(apiUrl).track(restaurantId, { type: 'waiter_call' }, locale);
    // A silent "Guest": the table's page brings the phone in as that person.
    if (answer.joined) seatStore.joinedByCall();
  };

  // The allergen footer's "Call staff" asks for allergy help at once.
  useEffect(() => {
    if (!open || !requested) return;
    const type = callStore.takeRequest();
    // After this effect: the call's own state changes belong to the call, not to the render.
    if (type) void Promise.resolve().then(() => call(type));
    // `call` is the same work on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, requested]);

  // While a call waits, ask how it stands.
  const waiting = calls.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      readMyCalls(apiUrl, qrToken)
        .then((mine) => {
          if (mine) callStore.set(mine);
        })
        .catch(() => {
          // A passing failure: asked again at the next tick.
        });
    }, CALL_POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [waiting, apiUrl, qrToken]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-w-md" data-testid="call-sheet">
        <SheetTitle>{t('title')}</SheetTitle>
        <SheetDescription className="text-small text-muted">{t('description')}</SheetDescription>
        <p className="sr-only" aria-live="polite" data-testid="call-said">
          {said}
        </p>
        {calls.length > 0 ? (
          <ul className="flex flex-col gap-2" data-testid="my-calls">
            {calls.map((each) => (
              <li
                key={each.id}
                className="flex items-center justify-between gap-3 rounded-image border border-line p-3"
                data-testid="my-call"
                data-status={each.status}
              >
                <span className="font-semibold">{t(`kind.${each.type}`)}</span>
                <StatusChip tone={each.status === 'acknowledged' ? 'kitchen' : 'waiting'}>
                  {each.status === 'acknowledged' ? t('onTheWay') : t('sent')}
                </StatusChip>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="grid grid-cols-1 gap-2" role="group" aria-label={t('choose')}>
          {DINER_CALL_TYPES.map((type) => (
            <Button
              key={type}
              type="button"
              variant="secondary"
              disabled={busy !== null}
              aria-busy={busy === type}
              data-testid={`call-${type}`}
              onClick={() => {
                // At a table that orders, the bill is asked for on its own tab (P5-T02.b).
                if (type === 'request_bill' && callStore.showBill()) onOpenChange(false);
                else void call(type);
              }}
            >
              {busy === type ? t('calling') : t(`ask.${type}`)}
            </Button>
          ))}
        </div>
        {problem ? (
          <p
            role="alert"
            className="text-small font-semibold text-danger-text"
            data-testid="call-problem"
          >
            {problem.kind === 'limited' ? t('limited', { seconds: problem.seconds }) : t('failed')}
          </p>
        ) : null}
        <p className="text-caption text-muted">{t('billNote')}</p>
      </SheetContent>
    </Sheet>
  );
}
