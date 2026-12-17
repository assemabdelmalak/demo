import { z } from 'zod';

/**
 * Cache names for the published menu (ARCHITECTURE §7, ADR-041), shared by the API, which clears
 * them on publish, and the readers that fill them (P3: the diner's pointer and menu pages).
 */
export const menuCache = {
  /**
   * Valkey key of a restaurant's current version with its public profile (`menuPointerSchema`),
   * cached for 15 s by the public resolve routes (ADR-049) and deleted by every publish.
   */
  pointerKey: (restaurantId: string) => `menu:${restaurantId}:pointer`,
  /** Seconds the pointer lives; bounds how long a missed delete can show an older version. */
  pointerTtlSeconds: 15,
  /** Next.js cache tag of everything the diner renders from a restaurant's menu. */
  tag: (restaurantId: string) => `menu:${restaurantId}`,
} as const;

/**
 * The body of the diner's `POST /api/revalidate` (ADR-049): the tags a publish clears, a few at a
 * time, and only menu tags, so nothing else the diner keeps can be cleared from outside.
 */
export const menuRevalidateBodySchema = z.strictObject({
  tags: z
    .array(z.string().regex(/^menu:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/))
    .min(1)
    .max(10),
});
export type MenuRevalidateBody = z.infer<typeof menuRevalidateBodySchema>;

/**
 * Valkey names of the live availability copy (ADR-042). The copy is only ever a cache: it
 * carries the generation it was built at, and every change bumps the generation after its
 * commit, so a copy built from rows read before a change is never used after it.
 */
export const availabilityCache = {
  /** The copy (`AvailabilitySource` as JSON, with its generation), kept for a short while. */
  copyKey: (restaurantId: string) => `avail:${restaurantId}`,
  /** A counter bumped after each committed change of availability, rate or published version. */
  generationKey: (restaurantId: string) => `avail:${restaurantId}:gen`,
  /** Seconds a copy lives; bounds how long a missed bump can show a stale answer. */
  copyTtlSeconds: 15,
} as const;
