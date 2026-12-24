'use client';

import { useLocale, useTranslations } from 'next-intl';

import { useConnectivity } from '@/lib/connectivity.client';

/** "Saved 14:05" in the phone's own clock, with Western digits in both languages (UX §2). */
export function formatSavedTime(at: string | number, locale: string): string {
  const date = new Date(at);
  const sameDay = new Date().toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(`${locale}-u-nu-latn`, {
    ...(sameDay ? {} : { day: 'numeric', month: 'short' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * The top banner while the phone is offline (UX §6.1, P3-T06): the menu shown is the one saved on
 * the phone, and when it was saved. A page opened online and then cut off shows the time it was
 * opened. Nothing shows online, on the server, or before the first check says offline. At a table
 * where diners order (`ordering`) it also says that ordering comes back with the connection
 * (UX §6.8, P5-T02.b).
 */
export function OfflineBanner({ ordering = false }: { ordering?: boolean }) {
  const t = useTranslations('offline');
  const locale = useLocale();
  const { status, savedAt, shownAt } = useConnectivity();
  if (status !== 'offline') return null;
  return (
    <div
      role="status"
      className="bg-ink px-4 py-2 text-small text-surface"
      data-testid="offline-banner"
    >
      <p className="mx-auto max-w-md">
        {t('banner')} {t('bannerSaved', { time: formatSavedTime(savedAt ?? shownAt, locale) })}
        {ordering ? ` ${t('bannerOrdering')}` : null}
      </p>
    </div>
  );
}
