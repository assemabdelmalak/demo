'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import {
  Alert,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@radd/ui';

import { useSignOut } from './use-sign-out';

/**
 * The signed-in person's menu: who they are, two-factor settings and sign out. On a shared
 * tablet (a PIN session) it also leads back to the switch page, for the next person.
 */
export function UserMenu({
  name,
  email,
  switchHref,
}: {
  name: string;
  email: string;
  switchHref?: string | undefined;
}) {
  const t = useTranslations('shell');
  const router = useRouter();
  const { signOut, failed } = useSignOut();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="rounded-chip">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <circle cx="12" cy="8" r="4" />
              <path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5" />
            </svg>
            <span className="sr-only">{t('account')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>
            <span className="block text-small font-semibold text-ink">{name}</span>
            {t.rich('signedInAs', { address: email, email: (chunks) => <bdi>{chunks}</bdi> })}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {switchHref ? (
            <DropdownMenuItem
              onSelect={() => {
                router.push(switchHref);
              }}
            >
              {t('switchPerson')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              router.push('/two-factor');
            }}
          >
            {t('twoFactor')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              void signOut();
            }}
          >
            {t('signOut')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {failed ? (
        <div className="fixed inset-x-4 bottom-4 z-50 sm:inset-x-auto sm:end-4 sm:w-96">
          <Alert tone="danger">{t('signOutFailed')}</Alert>
        </div>
      ) : null}
    </>
  );
}
