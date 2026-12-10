import { getTranslations } from 'next-intl/server';

import { TeamEditor } from '@/components/team/team-editor';
import { pageMetadata } from '@/lib/metadata';
import { activeMembership } from '@/lib/navigation';
import { requireRestaurant } from '@/lib/restaurant.server';
import { requireShell } from '@/lib/session.server';
import { loadDevices, loadMembers } from '@/lib/team.server';

export const generateMetadata = () => pageMetadata('nav.team');

/**
 * The team (P2-T11.b, ADR-044): members with their role and PIN, invitations still open, and the
 * restaurant's shared tablets. Owners and managers reach it; the page offers only what the
 * caller may do, and the API checks every change again.
 */
export default async function TeamPage({ params }: { params: Promise<{ rid: string }> }) {
  const { rid } = await params;
  const [{ me }, restaurant, members, devices, t] = await Promise.all([
    requireShell('owner'),
    requireRestaurant(rid),
    loadMembers(),
    loadDevices(rid),
    getTranslations(),
  ]);
  const membership = activeMembership(me);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-title font-semibold">{t('nav.team')}</h1>
        <p className="text-body text-muted">{t('team.intro')}</p>
      </header>
      <TeamEditor
        restaurantId={restaurant.id}
        timeZone={restaurant.timezone}
        caller={{
          userId: me.user.id,
          organizationId: membership?.organizationId ?? '',
          role: membership?.role ?? 'staff',
        }}
        initialMembers={members}
        initialDevices={devices}
      />
    </div>
  );
}
