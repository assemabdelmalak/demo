/**
 * Cache names for the published menu (ARCHITECTURE §7, ADR-041), shared by the API, which clears
 * them on publish, and the readers that fill them (P3: the diner's pointer and menu pages).
 */
export const menuCache = {
  /** Valkey key of a restaurant's current version number, cached for 15 s. */
  pointerKey: (restaurantId: string) => `menu:${restaurantId}:pointer`,
  /** Next.js cache tag of everything the diner renders from a restaurant's menu. */
  tag: (restaurantId: string) => `menu:${restaurantId}`,
} as const;
