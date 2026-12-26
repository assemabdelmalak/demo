'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Button } from '@radd/ui';

import { menuEvents } from '@/lib/analytics.client';
import { type MyReceiptRead, readMyReceipt } from '@/lib/my-receipt';

/**
 * **View receipt** (P5-T04.b, ADR-073, UX §6.6): this phone's own receipt, on its card of the bill
 * once its part is paid and on the thank-you screen. Nothing shows for someone who has none. It
 * opens beside the table, so the table (or the thank-you screen) is still there after it.
 */
export function ReceiptLink({
  apiUrl,
  sessionId,
  restaurantId,
}: {
  apiUrl: string;
  sessionId: string;
  /** For what the phone reports (`receipt_view`, ADR-056). */
  restaurantId: string;
}) {
  const t = useTranslations('table.receipt');
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<MyReceiptRead | null>(null);

  useEffect(() => {
    let gone = false;
    void readMyReceipt(apiUrl, sessionId).then((answer) => {
      if (!gone) setRead(answer);
    });
    return () => {
      gone = true;
    };
  }, [apiUrl, sessionId, attempt]);

  if (!read || read.kind === 'none') return null;
  if (read.kind === 'failed') {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-small font-semibold text-danger-text">
          {t('failed')}
        </p>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-testid="receipt-retry"
          onClick={() => {
            setRead(null);
            setAttempt((before) => before + 1);
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }
  return (
    <Button asChild size="sm" variant="secondary" className="self-start">
      <a
        href={read.path}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="view-receipt"
        onClick={() => {
          menuEvents(apiUrl).track(restaurantId, { type: 'receipt_view' }, locale);
        }}
      >
        {t('view')}
      </a>
    </Button>
  );
}
