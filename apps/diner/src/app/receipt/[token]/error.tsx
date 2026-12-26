'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { startTransition } from 'react';

import { Button } from '@radd/ui';

/** The receipt did not load; trying again reads it from the server afresh. */
export default function ReceiptError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('receipt.retry');
  const router = useRouter();
  return (
    <main
      className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4"
      data-testid="receipt-error"
    >
      <h1 className="text-title font-semibold">{t('title')}</h1>
      <p className="text-body text-muted">{t('body')}</p>
      <Button
        className="self-start"
        onClick={() => {
          startTransition(() => {
            router.refresh();
            reset();
          });
        }}
      >
        {t('action')}
      </Button>
    </main>
  );
}
