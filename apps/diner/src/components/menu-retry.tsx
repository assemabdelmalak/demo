'use client';

import { useTranslations } from 'next-intl';

import { Button } from '@radd/ui';

/**
 * The menu could not be loaded: replaced twice while loading (two publishes at once), or the API
 * did not answer. Never a loop: the diner chooses when to try again (ADR-049).
 */
export function MenuRetry({ reset }: { reset: () => void }) {
  const t = useTranslations('menu.retry');
  return (
    <main
      className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4"
      data-testid="menu-retry"
    >
      <h1 className="text-title font-semibold">{t('title')}</h1>
      <p className="text-body text-muted">{t('body')}</p>
      <Button className="self-start" onClick={reset}>
        {t('action')}
      </Button>
    </main>
  );
}
