'use client';

import { useTranslations } from 'next-intl';

import { Alert, Button } from '@radd/ui';

import { useSignOut } from '@/components/shell/use-sign-out';

/** The way out of "Create your restaurant", which has no shell and so no account menu. */
export function SignOutButton() {
  const t = useTranslations();
  const { signOut, failed } = useSignOut();
  return (
    <>
      {failed ? <Alert tone="danger">{t('shell.signOutFailed')}</Alert> : null}
      <Button
        variant="secondary"
        onClick={() => {
          void signOut();
        }}
      >
        {t('createRestaurant.signOut')}
      </Button>
    </>
  );
}
