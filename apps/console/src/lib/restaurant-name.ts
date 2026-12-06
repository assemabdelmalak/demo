/**
 * A restaurant's name for the console's reader: in their language, else the restaurant's default
 * language, else any language it has, else its slug. Pure and client-safe.
 */
export function restaurantName(
  restaurant: { name: Partial<Record<string, string>>; defaultLocale: string; slug: string },
  locale: string,
): string {
  const { name } = restaurant;
  const chosen =
    name[locale] ?? name[restaurant.defaultLocale] ?? Object.values(name).find((value) => !!value);
  return chosen?.trim() ? chosen : restaurant.slug;
}
