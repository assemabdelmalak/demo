'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';

import { MenuRetry } from '@/components/menu-retry';

/** The menu did not load; trying again reads it from the server afresh. */
export default function MenuError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  return (
    <MenuRetry
      reset={() => {
        startTransition(() => {
          router.refresh();
          reset();
        });
      }}
    />
  );
}
