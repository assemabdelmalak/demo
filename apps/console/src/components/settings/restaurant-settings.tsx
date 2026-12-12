'use client';

import { useState } from 'react';

import { ChargesSection } from './charges-section';
import { ExchangeRateSection } from './exchange-rate-section';
import { ImagesSection } from './images-section';
import { LanguagesSection } from './languages-section';
import { MenuLayoutSection } from './menu-layout-section';
import { OpeningHoursSection } from './opening-hours-section';
import { OrderingSection } from './ordering-section';
import { ProfileSection } from './profile-section';
import { ThemeSection } from './theme-section';

import { type RestaurantDetail } from '@/lib/restaurant-settings';

/**
 * Every settings section of one restaurant (P2-T01.c). Each saves on its own; what one save
 * returns is the restaurant every section shows next, so a section that depends on another (the
 * name fields follow the enabled languages) is never out of date.
 */
export function RestaurantSettings({
  initial,
  menuLinkBase,
}: {
  initial: RestaurantDetail;
  /** The diner's menu link up to the slug (`lib/menu-link.ts`). */
  menuLinkBase: string;
}) {
  const [restaurant, setRestaurant] = useState(initial);
  const props = { restaurant, onSaved: setRestaurant };
  return (
    <div className="flex flex-col gap-6">
      <ProfileSection {...props} menuLinkBase={menuLinkBase} />
      <ImagesSection {...props} />
      <OpeningHoursSection {...props} />
      <LanguagesSection {...props} />
      <ChargesSection {...props} />
      <ExchangeRateSection {...props} />
      <OrderingSection {...props} />
      <MenuLayoutSection {...props} />
      <ThemeSection {...props} />
    </div>
  );
}
