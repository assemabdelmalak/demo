'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, useToast } from '@radd/ui';

import { useFloorFailure } from './use-floor-failure';

import { useServeDish } from '@/components/kitchen/use-kitchen-api';
import { lineDetails, localized, minutesSince, type ReadyLine } from '@/lib/floor';

export interface ReadyPanelProps {
  lines: ReadyLine[];
  restaurantId: string;
  pinSession: boolean;
  now: number;
  onChanged: () => Promise<void>;
}

/**
 * Dishes the kitchen marked ready, oldest first (P4-T10, ADR-064): staff take each to its table
 * and press **Served**, which takes it off the floor and the kitchen display.
 */
export function ReadyPanel({ lines, restaurantId, pinSession, now, onChanged }: ReadyPanelProps) {
  const t = useTranslations('floor.ready');
  const locale = useLocale();
  const { toast } = useToast();
  const serve = useServeDish(restaurantId, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState<string | null>(null);

  const served = async (line: ReadyLine, name: string) => {
    if (busy) return;
    setBusy(line.item.id);
    const result = await serve(line.item.id);
    setBusy(null);
    if (result.ok) {
      toast({ title: t('done', { name, label: line.tableLabel }), tone: 'success' });
      await onChanged();
      return;
    }
    failed(result.failure);
  };

  return (
    <section aria-labelledby="floor-ready" className="flex flex-col gap-3">
      <h2 id="floor-ready" className="text-body font-semibold">
        {t('title', { count: lines.length })}
      </h2>
      {lines.length === 0 ? (
        <p className="text-small text-muted">{t('none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lines.map((line) => {
            const name = localized(line.item.name, locale);
            const details = lineDetails(line.item, locale);
            return (
              <li
                key={line.item.id}
                data-testid="floor-ready-line"
                data-item={line.item.id}
                data-table={line.tableLabel}
                className="flex items-center gap-3 rounded-sheet border border-border bg-card p-3"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="font-semibold">
                    <span className="tabular-nums">{line.item.quantity}×</span> <bdi>{name}</bdi>
                  </p>
                  {details.length > 0 ? (
                    <p className="text-small">
                      <bdi>{details.join(' · ')}</bdi>
                    </p>
                  ) : null}
                  <p className="text-caption text-muted">
                    {t('table', { label: line.tableLabel, number: line.roundNumber })} ·{' '}
                    <bdi>{t('forPerson', { name: line.personName })}</bdi> ·{' '}
                    {t('readyAgo', { minutes: minutesSince(line.readyAt, now) })}
                  </p>
                </div>
                <Button
                  size="sm"
                  aria-label={t('servedLabel', { name, label: line.tableLabel })}
                  disabled={busy !== null}
                  onClick={() => void served(line, name)}
                >
                  {t('served')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
