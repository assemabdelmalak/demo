import { getLocale } from 'next-intl/server';
import { type ReactNode } from 'react';

import { AppShell } from '@/components/shell/app-shell';
import { restaurantName } from '@/lib/restaurant-name';
import { loadRestaurants, type Restaurant, requireRestaurant } from '@/lib/restaurant.server';
import { requireShell } from '@/lib/session.server';

/**
 * One restaurant's pages (ADR-036). Owners and managers share this shell; the API decides what
 * each may change (P1-T05). The restaurant comes from the URL and is checked against the API, so
 * another organisation's restaurant is a 404 here as it is there.
 */
export default async function RestaurantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ rid: string }>;
}) {
  const context = await requireShell('owner');
  const { rid } = await params;
  const [current, restaurants, locale] = await Promise.all([
    requireRestaurant(rid),
    loadRestaurants(),
    getLocale(),
  ]);
  const summary = (restaurant: Restaurant) => ({
    id: restaurant.id,
    name: restaurantName(restaurant, locale),
  });
  return (
    <AppShell
      shell="owner"
      context={context}
      restaurant={{ current: summary(current), restaurants: restaurants.map(summary) }}
    >
      {children}
    </AppShell>
  );
}
