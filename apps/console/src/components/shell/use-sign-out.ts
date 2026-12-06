'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { authClient } from '@/lib/auth-client';
import { runAuth } from '@/lib/auth-errors';
import { SIGN_IN_PATH } from '@/lib/navigation';

/**
 * Signs out and goes to sign-in. `failed` says the session is still valid (offline, say), so the
 * page can say so instead of pretending.
 */
export function useSignOut(): { signOut: () => Promise<void>; failed: boolean } {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setFailed(false);
    const result = await runAuth(() => authClient().signOut());
    if (!result.ok) {
      setFailed(true);
      return;
    }
    router.replace(SIGN_IN_PATH);
    router.refresh();
  }

  return { signOut, failed };
}
