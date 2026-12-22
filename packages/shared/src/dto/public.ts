import { z } from 'zod';

import { ORDERING_MODES } from '../enums.js';
import { snapshotRestaurantSchema } from '../menu/snapshot.js';
import { openStatusSchema } from '../open-status.js';
import { openingHoursSlotSchema } from '../opening-hours.js';
import { publicSessionSummarySchema } from '../sessions.js';
import { localizedTextViewSchema } from './restaurants.js';

/**
 * What a diner's phone resolves before it loads a menu (P3-T01.a, ADR-049): a table's printed
 * code (`GET /v1/public/tables/{qrToken}`) or a restaurant's own link
 * (`GET /v1/public/restaurants/{slug}`), and the anonymous device cookie
 * (`POST /v1/public/devices`).
 */

/**
 * The restaurant as diners see it at the current published version: taken from the snapshot,
 * never from the live settings, so a renamed restaurant reaches diners at the next publish like
 * every other setting (ADR-037). Enough to title a page, theme it and choose its language before
 * the menu itself arrives.
 */
export const publicRestaurantProfileSchema = snapshotRestaurantSchema.pick({
  id: true,
  slug: true,
  name: true,
  logo: true,
  theme: true,
  timezone: true,
  locales: true,
  defaultLocale: true,
});
export type PublicRestaurantProfile = z.infer<typeof publicRestaurantProfileSchema>;

/** `GET /v1/public/restaurants/{slug}`. */
export const publicRestaurantSchema = z.object({
  restaurant: publicRestaurantProfileSchema,
  /** The current published version: fetch `/menus/{restaurant.id}/versions/{menuVersion}`. */
  menuVersion: z.int().min(1),
  /** Open or closed now, on the restaurant's clock; null when it has no opening hours. */
  openStatus: openStatusSchema.nullable(),
});
export type PublicRestaurant = z.infer<typeof publicRestaurantSchema>;

/**
 * `GET /v1/public/tables/{qrToken}`: the restaurant answer plus the table, how it orders and who
 * is sitting there now (P4-T02.a, ADR-059). Never cached: the session changes by the second.
 */
export const publicTableSchema = publicRestaurantSchema.extend({
  table: z.object({
    id: z.uuid(),
    /** What staff and diners call it: "12", "T3", "Bar 2". */
    label: z.string(),
    /** The area's name, when the table has one (Indoor, Terrace). */
    area: localizedTextViewSchema.nullable(),
  }),
  /**
   * How this table orders: the live session's mode when there is one (a mode change applies to
   * new sessions only, GROUP_ORDERING §2), else the restaurant's. `browse_only` hides joining.
   */
  orderingMode: z.enum(ORDERING_MODES),
  /** The table's live session, or null when nobody has joined it. */
  session: publicSessionSummarySchema.nullable(),
});
export type PublicTable = z.infer<typeof publicTableSchema>;

/**
 * The path parameters are only length-checked: a malformed code or link answers the same
 * `404` as an unknown one, so a guesser learns nothing from the difference (ADR-049).
 */
export const publicTableParamsSchema = z.strictObject({ qrToken: z.string().min(1).max(64) });
export const publicRestaurantParamsSchema = z.strictObject({ slug: z.string().min(1).max(64) });

/** `POST /v1/public/devices`: the browser's anonymous ID, also set in the `rm_dev` cookie. */
export const dinerDeviceSchema = z.object({ deviceId: z.uuid() });
export type DinerDeviceView = z.infer<typeof dinerDeviceSchema>;

/**
 * What the API keeps for 15 s under `menuCache.pointerKey` (ADR-049): the published version and
 * the parts of its snapshot the resolve routes answer with. Publishing deletes it (ADR-041).
 */
export const menuPointerSchema = z.object({
  version: z.int().min(1),
  restaurant: publicRestaurantProfileSchema,
  openingHours: z.array(openingHoursSlotSchema),
});
export type MenuPointer = z.infer<typeof menuPointerSchema>;
