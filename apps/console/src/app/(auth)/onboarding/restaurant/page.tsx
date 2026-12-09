import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { loadEnv } from '@radd/config/env';
import { isLocale } from '@radd/shared/i18n';

import { RestaurantForm } from './restaurant-form';
import { SignOutButton } from './sign-out-button';

import { AuthHeading } from '@/components/auth/auth-heading';
import { menuLinkBase } from '@/lib/menu-link';
import { pageMetadata } from '@/lib/metadata';
import { RESTAURANT_ONBOARDING_PATH } from '@/lib/navigation';
import { ownerHome } from '@/lib/restaurant.server';
import { requireShell } from '@/lib/session.server';

export const generateMetadata = () => pageMetadata('createRestaurant.title');

/**
 * "Create your restaurant" (ADR-036, P2-T01.c): where an owner or manager lands while the
 * organisation has no restaurant. Once one exists, they are sent to it. The sign-out button stays
 * as the way out, as this page has no shell and so no account menu.
 */
export default async function OnboardingRestaurantPage() {
  const { membership } = await requireShell('owner');
  const home = await ownerHome();
  if (home !== RESTAURANT_ONBOARDING_PATH) redirect(home);
  const [t, locale] = await Promise.all([getTranslations('createRestaurant'), getLocale()]);
  return (
    <>
      <AuthHeading
        title={t('title')}
        subtitle={membership ? <bdi>{membership.name}</bdi> : undefined}
      />
      <p>{t('intro')}</p>
      {/* The console's language is the likeliest main language of the menu. */}
      <RestaurantForm
        initialLocale={isLocale(locale) ? locale : 'en'}
        menuLinkBase={menuLinkBase(loadEnv('console').DINER_PUBLIC_URL)}
      />
      <SignOutButton />
    </>
  );
}
