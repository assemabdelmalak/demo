import { notFound, redirect } from 'next/navigation';

import { isRestaurantId, restaurantPath } from '@/lib/navigation';

/**
 * `/r/{id}` on its own opens the restaurant's first section, where the layout checks the ID.
 * Only a well-formed ID is put into the redirect.
 */
export default async function RestaurantIndexPage({
  params,
}: {
  params: Promise<{ rid: string }>;
}) {
  const { rid } = await params;
  if (!isRestaurantId(rid)) notFound();
  redirect(restaurantPath(rid.toLowerCase()));
}
