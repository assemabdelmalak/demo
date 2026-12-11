import { redirect } from 'next/navigation';

import { activeMembership, destinationFor, shellForRole, SIGN_IN_PATH } from '@/lib/navigation';
import { ownerHome } from '@/lib/restaurant.server';
import { loadMe } from '@/lib/session.server';

/**
 * The console's front door: sign-in, onboarding, the role's home, or for owners and managers the
 * restaurant they used last (ADR-036).
 */
export default async function ConsoleHomePage() {
  const me = await loadMe();
  if (!me) redirect(SIGN_IN_PATH);
  const membership = activeMembership(me);
  if (membership && shellForRole(membership.role) === 'owner') redirect(await ownerHome());
  redirect(destinationFor(me));
}
