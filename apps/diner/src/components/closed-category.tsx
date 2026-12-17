import { getTranslations } from 'next-intl/server';

import { type AvailabilitySchedule } from '@radd/shared';

import { scheduleDays, scheduleLines } from '@/lib/menu-availability';

/**
 * A category outside its serving hours (ADR-050): its hours in place of its dishes, so the diner
 * knows when to come back. Times on the restaurant's clock, Western digits in every language.
 */
export async function ClosedCategory({
  schedule,
  locale,
}: {
  schedule: AvailabilitySchedule | null;
  locale: string;
}) {
  const t = await getTranslations('menu.closed');
  const words = { everyDay: t('everyDay'), separator: t('separator') };
  return (
    <div
      className="flex flex-col gap-1 rounded-image border border-line px-4 py-3"
      data-testid="category-closed"
    >
      <p className="text-body font-semibold">{t('title')}</p>
      {(schedule ? scheduleLines(schedule) : []).map((line, index) => (
        <p key={index} className="text-small text-muted">
          {t('hours', {
            days: scheduleDays(line, `${locale}-u-nu-latn`, words),
            from: line.from,
            to: line.to,
          })}
        </p>
      ))}
    </div>
  );
}
