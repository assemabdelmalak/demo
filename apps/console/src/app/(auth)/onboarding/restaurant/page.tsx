import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { SignOutButton } from './sign-out-button';

import { AuthHeading } from '@/components/auth/auth-heading';
import { pageMetadata } from '@/lib/metadata';
import { RESTAURANT_ONBOARDING_PATH } from '@/lib/navigation';
import { ownerHome } from '@/lib/restaurant.server';
import { requireShell } from '@/lib/session.server';

export const generateMetadata = () => pageMetadata('noRestaurant.title');

/**
 * Where an owner or manager lands while the organisation has no restaurant (ADR-036). P2-T01.c
 * turns it into "Create your restaurant"; until then it says what is going on and offers a way
 * out. Once a restaurant exists, it sends them there.
 */
export default async function OnboardingRestaurantPage() {
  const { membership } = await requireShell('owner');
  const home = await ownerHome();
  if (home !== RESTAURANT_ONBOARDING_PATH) redirect(home);
  const t = await getTranslations('noRestaurant');
  return (
    <>
      <AuthHeading
        title={t('title')}
        subtitle={membership ? <bdi>{membership.name}</bdi> : undefined}
      />
      <p>{t('body')}</p>
      <SignOutButton />
    </>
  );
}
