'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, StatusChip, useToast } from '@radd/ui';

import { useAnswerCall } from './use-floor-api';
import { useFloorFailure } from './use-floor-failure';

import { type FloorCall, minutesSince } from '@/lib/floor';

export interface CallsPanelProps {
  calls: FloorCall[];
  restaurantId: string;
  pinSession: boolean;
  now: number;
  onChanged: () => Promise<void>;
}

/**
 * Waiter calls not yet done, oldest first (P4-T11, ADR-065; UX §7): each with its table, what
 * the table asked for, who asked and when. **On my way** tells the phone "On the way"; **Done**
 * takes the call off the floor and the phone.
 */
export function CallsPanel({ calls, restaurantId, pinSession, now, onChanged }: CallsPanelProps) {
  const t = useTranslations('floor.calls');
  const { toast } = useToast();
  const answer = useAnswerCall(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState<string | null>(null);

  const act = async (call: FloorCall, action: 'ack' | 'resolve') => {
    if (busy) return;
    setBusy(call.call.id);
    const result = await answer({ callId: call.call.id, action });
    setBusy(null);
    if (result.ok) {
      toast({
        title: t(action === 'ack' ? 'acked' : 'resolved', { label: call.tableLabel }),
        tone: 'success',
      });
      await onChanged();
      return;
    }
    failed(result.failure);
  };

  return (
    <section aria-labelledby="floor-calls" className="flex flex-col gap-3">
      <h2 id="floor-calls" className="text-body font-semibold">
        {t('title', { count: calls.length })}
      </h2>
      {calls.length === 0 ? (
        <p className="text-small text-muted">{t('none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {calls.map((call) => {
            const kind = t(`type.${call.call.type}`);
            const onTheWay = call.call.status === 'acknowledged';
            return (
              <li
                key={call.call.id}
                data-testid="floor-call"
                data-call={call.call.id}
                data-table={call.tableLabel}
                data-status={call.call.status}
                className="flex flex-wrap items-center gap-3 rounded-sheet border border-border bg-card p-3"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="font-semibold">
                    {t('table', { label: call.tableLabel })} · {kind}
                  </p>
                  {call.note ? (
                    <p className="text-small">
                      <bdi>{call.note}</bdi>
                    </p>
                  ) : null}
                  <p className="text-caption text-muted">
                    {call.personName ? (
                      <>
                        <bdi>{t('from', { name: call.personName })}</bdi> ·{' '}
                      </>
                    ) : null}
                    {t('ago', { minutes: minutesSince(call.call.createdAt, now) })}
                  </p>
                </div>
                {onTheWay ? <StatusChip tone="kitchen">{t('onTheWay')}</StatusChip> : null}
                <div className="flex gap-2">
                  {onTheWay ? null : (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t('ackLabel', { kind, label: call.tableLabel })}
                      disabled={busy !== null}
                      onClick={() => void act(call, 'ack')}
                    >
                      {t('ack')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    aria-label={t('resolveLabel', { kind, label: call.tableLabel })}
                    disabled={busy !== null}
                    onClick={() => void act(call, 'resolve')}
                  >
                    {t('resolve')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
