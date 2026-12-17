import { loadPublicEnv } from '@radd/config/env';

import { LiveMenu } from '@/components/live-menu';
import { getRestaurant, getTable } from '@/lib/menu-data.server';

/**
 * The live connection for a menu page's restaurant (P3-T09), placed in the segment's layout so it
 * stays open while dishes open and close over the menu. It uses the page's own lookup (the same
 * request, read once); when that fails the page shows its own error and this adds nothing.
 */
export async function LiveMenuFor(props: { slug: string } | { qrToken: string }) {
  let restaurantId: string;
  try {
    const found = 'slug' in props ? await getRestaurant(props.slug) : await getTable(props.qrToken);
    if (found.kind !== 'ok') return null;
    restaurantId = found.value.restaurant.id;
  } catch {
    return null;
  }
  return (
    <LiveMenu restaurantId={restaurantId} apiUrl={loadPublicEnv('diner').NEXT_PUBLIC_API_URL} />
  );
}
