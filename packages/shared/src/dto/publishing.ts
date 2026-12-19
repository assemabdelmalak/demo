import { z } from 'zod';

import { RESTAURANT_STATUSES } from '../enums.js';
import { type SnapshotDiff } from '../menu/diff.js';
import { menuSnapshotContentSchema } from '../menu/snapshot.js';
import { type SnapshotStats } from '../menu/stats.js';
import { localizedTextViewSchema, MENU_LAYOUTS } from './restaurants.js';

// Publishing the menu (P2-T08, ADR-041). The snapshot itself is `menuSnapshotSchema`.

export const snapshotStatsSchema = z.object({
  items: z.int(),
  categories: z.int(),
  /** Published dishes whose allergens diners will see as "Not confirmed — ask staff". */
  unconfirmedAllergenItems: z.int(),
  /** Published dishes and categories missing a name in one of the menu's languages. */
  missingTranslations: z.int(),
}) satisfies z.ZodType<SnapshotStats>;

const dishRef = z.object({ id: z.uuid(), name: localizedTextViewSchema });

export const snapshotDiffSchema = z.object({
  /** A new menu layout (ADR-050); null when it stays the same, and before the first publish. */
  layout: z
    .object({ from: z.enum(MENU_LAYOUTS), to: z.enum(MENU_LAYOUTS) })
    .meta({ description: 'Null when the layout stays the same' })
    .nullable(),
  added: z.array(dishRef),
  removed: z.array(dishRef),
  priceChanges: z.array(
    dishRef.extend({
      /** The size whose price changed; null for a dish with one price. */
      variantId: z.uuid().meta({ description: 'Null for a dish with one price' }).nullable(),
      variantName: localizedTextViewSchema.nullable(),
      from: z.int(),
      to: z.int(),
    }),
  ),
}) satisfies z.ZodType<SnapshotDiff>;

/** One published version, without its snapshot. */
export const menuVersionSchema = z.object({
  id: z.uuid(),
  version: z.int().min(1),
  snapshotHash: z.string(),
  stats: snapshotStatsSchema,
  publishedAt: z.iso.datetime(),
  publishedByUserId: z.uuid(),
  /** Whether diners are served this version now. */
  current: z.boolean(),
});
export type MenuVersionView = z.infer<typeof menuVersionSchema>;

/** `POST /v1/restaurants/{rid}/menu/publish`. */
export const publishMenuResultSchema = z.object({
  version: menuVersionSchema,
  /** The version it replaced; null for the first publish. */
  previousVersion: z.int().meta({ description: 'Null for the first publish' }).nullable(),
  stats: snapshotStatsSchema,
  diff: snapshotDiffSchema,
});
export type PublishMenuResult = z.infer<typeof publishMenuResultSchema>;

/** `GET /v1/restaurants/{rid}/menu/versions`: newest first; the cursor is a version number. */
export const listMenuVersionsQuerySchema = z.strictObject({
  cursor: z
    .string()
    .regex(/^[1-9][0-9]{0,8}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListMenuVersionsQuery = z.infer<typeof listMenuVersionsQuerySchema>;

export const menuVersionListSchema = z.object({
  items: z.array(menuVersionSchema),
  nextCursor: z.string().meta({ description: 'Null on the last page' }).nullable(),
});
export type MenuVersionList = z.infer<typeof menuVersionListSchema>;

/**
 * `GET /v1/restaurants/{rid}/menu/draft`: what publishing now would change, for the publish bar
 * and dialog. `unpublishedChanges` compares content hashes, so saving a dish back to what it
 * was leaves nothing to publish.
 */
export const menuDraftSummarySchema = z.object({
  restaurantStatus: z.enum(RESTAURANT_STATUSES),
  current: menuVersionSchema.nullable(),
  draft: z.object({
    snapshotHash: z.string(),
    stats: snapshotStatsSchema,
    /** Against the current version; every dish is added before the first publish. */
    diff: snapshotDiffSchema,
    /**
     * Dishes diners cannot order with what is switched off now, because a required choice has
     * run out (P4-T09.c, ADR-052): each with the groups left with too few options, in menu order.
     * Diners see these as "Not available today" until an option is back.
     */
    requiredChoiceSoldOut: z.array(
      dishRef.extend({
        groups: z.array(z.object({ id: z.uuid(), name: localizedTextViewSchema })),
      }),
    ),
  }),
  unpublishedChanges: z.boolean(),
});
export type MenuDraftSummary = z.infer<typeof menuDraftSummarySchema>;

/** A preview token: 32 random bytes, base64url. It is the only credential the link carries. */
export const menuPreviewTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** How many preview links a restaurant may have open at once (ADR-041). */
export const MAX_OPEN_MENU_PREVIEWS = 20;

/**
 * An open preview link as `GET …/menu/previews` lists it, so an owner can cancel any of them.
 * The token is left out: the list names links, it does not hand them out again.
 */
export const menuPreviewLinkSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  createdByUserId: z.uuid(),
});
export type MenuPreviewLink = z.infer<typeof menuPreviewLinkSchema>;

/** `GET /v1/restaurants/{rid}/menu/previews`: the open links, newest first. */
export const menuPreviewLinkListSchema = z.object({ items: z.array(menuPreviewLinkSchema) });
export type MenuPreviewLinkList = z.infer<typeof menuPreviewLinkListSchema>;

/** `POST /v1/restaurants/{rid}/menu/previews`: the new link, with its token this once. */
export const menuPreviewCreatedSchema = menuPreviewLinkSchema.extend({
  token: menuPreviewTokenSchema,
});
export type MenuPreviewCreated = z.infer<typeof menuPreviewCreatedSchema>;

/** `GET /v1/public/menu-previews/{token}`: the draft as it would publish, for one hour. */
export const menuPreviewSchema = z.object({
  expiresAt: z.iso.datetime(),
  snapshot: menuSnapshotContentSchema,
  /**
   * LBP per 1 USD when the link was made (ADR-051): the preview route reads no tenant table, so
   * the rate the second price line uses travels with the draft. A published menu reads it live.
   */
  lbpRate: z.int().positive(),
});
export type MenuPreview = z.infer<typeof menuPreviewSchema>;

export const menuPreviewParamsSchema = z.strictObject({ token: menuPreviewTokenSchema });

export const publicMenuVersionParamsSchema = z.strictObject({
  restaurantId: z.uuid(),
  version: z.coerce.number().int().min(1).max(999_999_999),
});
