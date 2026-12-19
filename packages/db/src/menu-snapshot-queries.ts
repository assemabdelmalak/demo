import { eq } from 'drizzle-orm';

import {
  buildAiContext,
  buildMenuSnapshot,
  diffSnapshots,
  estimateAiContextTokens,
  isUuid,
  type MenuSnapshot,
  type MenuSnapshotContent,
  menuSnapshotSchema,
  type SnapshotDiff,
  type SnapshotDraft,
  type SnapshotImage,
  type SnapshotStats,
  snapshotStats,
  type LocalizedText,
  unmeetableRequiredChoices,
  versionedSnapshot,
} from '@radd/shared';
import { menuSnapshotHash } from '@radd/shared/node';

import { type Db } from './client.js';
import { type AssetRow, AssetsRepository } from './repositories/assets.js';
import { MenuAllergensRepository } from './repositories/menu-allergens.js';
import { MenuItemsRepository } from './repositories/menu-items.js';
import {
  type MenuVersionRow,
  MenuVersionsRepository,
  type RestaurantDraftRow,
} from './repositories/menu-versions.js';
import { ModifierGroupsRepository } from './repositories/modifier-groups.js';
import { menuVersions } from './schema/menu.js';
import {
  type DbTransaction,
  retryOnSerializationFailure,
  withPublic,
  withTenant,
} from './tenant.js';

/** A processed image as a snapshot stores it: CDN keys only, never the original or its bytes. */
function snapshotImage(asset: AssetRow | undefined): SnapshotImage | null {
  if (!asset || asset.width === null || asset.height === null) return null;
  return {
    width: asset.width,
    height: asset.height,
    thumbhash: asset.thumbhash,
    variants: asset.variants.map(({ format, width, key }) => ({ format, width, key })),
  };
}

/** What the kitchen has switched off ("86") right now; live state, never part of a version. */
export interface DraftUnavailable {
  itemIds: ReadonlySet<string>;
  optionIds: ReadonlySet<string>;
}

export interface LoadedDraft {
  draft: SnapshotDraft;
  restaurant: RestaurantDraftRow;
  unavailable: DraftUnavailable;
}

/**
 * Reads a restaurant's whole draft as `buildMenuSnapshot` takes it. Runs inside `withTenant`;
 * call it in a `repeatable read` transaction so every row comes from one instant (ADR-041), or a
 * change committed halfway could pair old allergen rows with new ingredients. `forUpdate` locks
 * the restaurant row first, which is what a publish does. Images count only once processed.
 */
export async function loadSnapshotDraft(
  restaurantId: string,
  { forUpdate = false }: { forUpdate?: boolean } = {},
): Promise<LoadedDraft | undefined> {
  const versions = new MenuVersionsRepository();
  const restaurant = await versions.restaurant(restaurantId, { forUpdate });
  if (!restaurant) return undefined;

  const [categories, items, allergens, groups, faq] = [
    await versions.categories(restaurantId),
    await new MenuItemsRepository().list(restaurantId),
    await new MenuAllergensRepository().dishes(restaurantId),
    await new ModifierGroupsRepository().list(restaurantId),
    await versions.faq(restaurantId),
  ];
  const imageIds = [
    restaurant.logoAssetId,
    restaurant.coverAssetId,
    ...items.map((item) => item.imageAssetId),
  ].filter((id): id is string => id !== null);
  const images = new Map(
    (await new AssetsRepository().findReadyImages([...new Set(imageIds)])).map((asset) => [
      asset.id,
      asset,
    ]),
  );
  const image = (id: string | null) => (id === null ? null : snapshotImage(images.get(id)));
  const allergensOf = new Map(allergens.map((dish) => [dish.id, dish]));

  const draft: SnapshotDraft = {
    restaurant: {
      id: restaurant.id,
      slug: restaurant.slug,
      name: restaurant.name,
      description: restaurant.description,
      address: restaurant.address,
      city: restaurant.city,
      phone: restaurant.phone,
      whatsappNumber: restaurant.whatsappNumber,
      instagramHandle: restaurant.instagramHandle,
      logo: image(restaurant.logoAssetId),
      cover: image(restaurant.coverAssetId),
      theme: restaurant.theme,
      menuLayout: restaurant.menuLayout,
      timezone: restaurant.timezone,
      enabledLocales: restaurant.enabledLocales,
      defaultLocale: restaurant.defaultLocale,
      baseCurrency: restaurant.baseCurrency,
      showSecondaryCurrency: restaurant.showSecondaryCurrency,
      lbpRoundingStep: restaurant.lbpRoundingStep,
      lbpRoundingMode: restaurant.lbpRoundingMode,
      taxRateBps: restaurant.taxRateBps,
      taxInclusive: restaurant.taxInclusive,
      taxAppliesToService: restaurant.taxAppliesToService,
      serviceChargeBps: restaurant.serviceChargeBps,
      serviceChargeLabel: restaurant.serviceChargeLabel,
      orderingMode: restaurant.orderingMode,
      groupOrderingEnabled: restaurant.groupOrderingEnabled,
      openingHours: restaurant.openingHours,
    },
    categories,
    items: items.map((item) => {
      const dish = allergensOf.get(item.id);
      // Both lists are the live dishes of live categories, read from one snapshot.
      if (!dish) throw new Error(`no allergen rows loaded for dish ${item.id}`);
      return {
        id: item.id,
        categoryId: item.categoryId,
        name: item.name,
        description: item.description,
        basePriceMinor: item.basePriceMinor,
        image: image(item.imageAssetId),
        isVisible: item.isVisible,
        availabilitySchedule: item.availabilitySchedule,
        spiceLevel: item.spiceLevel,
        calories: item.calories,
        dietTags: item.dietTags,
        itemTags: item.itemTags,
        variants: item.variants,
        ingredients: item.ingredients,
        modifierGroupIds: item.modifierGroupIds,
        allergens: {
          confirmedAt: dish.allergensConfirmedAt,
          needsReview: dish.allergensNeedReview,
          storedHash: dish.storedBasisHash,
          currentHash: dish.currentBasisHash,
          rows: dish.allergens,
        },
      };
    }),
    modifierGroups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      minSelect: group.minSelect,
      maxSelect: group.maxSelect,
      options: group.options,
    })),
    faq,
  };
  const unavailable: DraftUnavailable = {
    itemIds: new Set(items.filter((item) => !item.isAvailable).map((item) => item.id)),
    optionIds: new Set(
      groups.flatMap((group) =>
        group.options.filter((option) => !option.isAvailable).map((option) => option.id),
      ),
    ),
  };
  return { draft, restaurant, unavailable };
}

/**
 * Runs `fn` as the tenant in a `repeatable read` transaction, once more after a serialisation
 * failure (ADR-041). Publishing and previewing use it: two simultaneous publishes of one
 * restaurant meet on its row lock, and the later one, retried, becomes the next version.
 */
export function withSnapshotTransaction<T>(
  db: Db,
  organizationId: string,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return retryOnSerializationFailure(() =>
    withTenant(db, organizationId, fn, { isolation: 'repeatable read' }),
  );
}

export interface DraftSnapshot {
  content: MenuSnapshotContent;
  hash: string;
  restaurant: RestaurantDraftRow;
  unavailable: DraftUnavailable;
}

/** The draft as it would publish now, without a number or time: for the preview and the console. */
export async function buildDraftSnapshot(restaurantId: string): Promise<DraftSnapshot | undefined> {
  const loaded = await loadSnapshotDraft(restaurantId);
  if (!loaded) return undefined;
  const content = buildMenuSnapshot(loaded.draft);
  return {
    content,
    hash: menuSnapshotHash(content),
    restaurant: loaded.restaurant,
    unavailable: loaded.unavailable,
  };
}

/** A stored snapshot, or null when it is not one this code wrote (a test fixture). */
function parseStored(snapshot: Record<string, unknown>): MenuSnapshot | null {
  const parsed = menuSnapshotSchema.safeParse(snapshot);
  return parsed.success ? parsed.data : null;
}

/** A dish diners could not order now, named for the publish dialog, with its empty groups. */
export interface RequiredChoiceSoldOutDish {
  id: string;
  name: LocalizedText;
  groups: { id: string; name: LocalizedText }[];
}

/** `unmeetableRequiredChoices` of a draft, with the names the console shows. */
function requiredChoiceSoldOutDishes(
  content: MenuSnapshotContent,
  unavailable: DraftUnavailable,
): RequiredChoiceSoldOutDish[] {
  return unmeetableRequiredChoices(content, unavailable.optionIds, unavailable.itemIds).flatMap(
    ({ itemId, groupIds }) => {
      const item = content.items[itemId];
      if (!item) return [];
      return [
        {
          id: itemId,
          name: item.name,
          groups: groupIds.flatMap((groupId) => {
            const group = content.modifierGroups[groupId];
            return group ? [{ id: groupId, name: group.name }] : [];
          }),
        },
      ];
    },
  );
}

export interface DraftSummary {
  restaurantStatus: RestaurantDraftRow['status'];
  current: MenuVersionRow | null;
  draft: {
    hash: string;
    stats: SnapshotStats;
    diff: SnapshotDiff;
    /**
     * Dishes of the draft that diners could not order with what is switched off now, because a
     * required choice has run out (P4-T09.c), in menu order.
     */
    requiredChoiceSoldOut: RequiredChoiceSoldOutDish[];
  };
  /** The draft's content differs from the published version's (or nothing is published). */
  unpublishedChanges: boolean;
}

/**
 * What publishing now would change: the draft's stats and its diff from the published version.
 * Run it in `withSnapshotTransaction` so the counts and the diff come from one instant.
 */
export async function summarizeDraft(restaurantId: string): Promise<DraftSummary | undefined> {
  const draft = await buildDraftSnapshot(restaurantId);
  if (!draft) return undefined;
  const pointer = draft.restaurant.publishedMenuVersionId;
  const stored =
    pointer === null ? undefined : await new MenuVersionsRepository().find(restaurantId, pointer);
  let current: MenuVersionRow | null = null;
  let previous: MenuSnapshot | null = null;
  if (stored) {
    const { snapshot, ...row } = stored;
    current = row;
    previous = parseStored(snapshot);
  }
  return {
    restaurantStatus: draft.restaurant.status,
    current,
    draft: {
      hash: draft.hash,
      stats: snapshotStats(draft.content),
      diff: diffSnapshots(previous, draft.content),
      requiredChoiceSoldOut: requiredChoiceSoldOutDishes(draft.content, draft.unavailable),
    },
    unpublishedChanges: current?.snapshotHash !== draft.hash,
  };
}

export interface PublishMenuInput {
  restaurantId: string;
  publishedByUserId: string;
  /** The new version's ID and time, from its number. Default: a new UUIDv7 and now. */
  stamp?: (version: number) => { id?: string; publishedAt: Date };
}

export type PublishMenuResult =
  | { outcome: 'not_found' }
  | { outcome: 'empty' }
  /** The draft is what diners already see; nothing was written. */
  | { outcome: 'unchanged'; version: MenuVersionRow }
  | {
      outcome: 'published';
      version: MenuVersionRow;
      /** The number of the version it replaced; null for the first publish. */
      previousVersion: number | null;
      stats: SnapshotStats;
      diff: SnapshotDiff;
    };

/**
 * Publishes the draft as the restaurant's next version (ADR-041): locks the restaurant, builds
 * the snapshot, the AI context and the stats, inserts the version, points the restaurant at it
 * and makes it live unless suspended. Run it inside `withSnapshotTransaction`; the caller adds
 * the audit entry and the `menu.published` event in the same transaction. An empty menu is
 * refused, because diners would scan a QR code into nothing, and so is a draft identical to the
 * published version (the owner's decision, ADR-041): a version that changes nothing would only
 * make the history harder to read. Of two simultaneous publishes of one change, the one retried
 * after the lock therefore finds nothing left to publish.
 */
export async function publishMenuVersion(input: PublishMenuInput): Promise<PublishMenuResult> {
  const loaded = await loadSnapshotDraft(input.restaurantId, { forUpdate: true });
  if (!loaded) return { outcome: 'not_found' };
  const content = buildMenuSnapshot(loaded.draft);
  if (Object.keys(content.items).length === 0) return { outcome: 'empty' };
  const hash = menuSnapshotHash(content);

  const versions = new MenuVersionsRepository();
  const pointer = loaded.restaurant.publishedMenuVersionId;
  const current = pointer === null ? undefined : await versions.find(input.restaurantId, pointer);
  if (current?.snapshotHash === hash) {
    const { snapshot: _snapshot, ...version } = current;
    return { outcome: 'unchanged', version };
  }

  const number = await versions.nextNumber(input.restaurantId);
  const stamp = input.stamp?.(number) ?? { publishedAt: new Date() };
  const snapshot = versionedSnapshot(content, number, stamp.publishedAt);
  const aiContextText = buildAiContext(content);
  const stats = snapshotStats(content);
  const version = await versions.insert({
    id: stamp.id,
    restaurantId: input.restaurantId,
    version: number,
    snapshot,
    snapshotHash: hash,
    aiContextText,
    aiContextTokens: estimateAiContextTokens(aiContextText),
    stats: { ...stats },
    publishedByUserId: input.publishedByUserId,
    publishedAt: stamp.publishedAt,
  });
  await versions.point(input.restaurantId, version.id);
  return {
    outcome: 'published',
    version,
    previousVersion: current?.version ?? null,
    stats,
    diff: diffSnapshots(current ? parseStored(current.snapshot) : null, content),
  };
}

export interface PublicMenuVersion {
  version: number;
  snapshotHash: string;
  snapshot: Record<string, unknown>;
}

/**
 * The version diners may read: the one a live restaurant points at, or undefined. Row Level
 * Security shows no other version under `withPublic`, so this can never serve an old one.
 */
export async function findPublicMenuVersion(
  db: Db,
  restaurantId: string,
): Promise<PublicMenuVersion | undefined> {
  if (!isUuid(restaurantId)) return undefined;
  return withPublic(db, async (tx) => {
    const [row] = await tx
      .select({
        version: menuVersions.version,
        snapshotHash: menuVersions.snapshotHash,
        snapshot: menuVersions.snapshot,
      })
      .from(menuVersions)
      .where(eq(menuVersions.restaurantId, restaurantId))
      .limit(1);
    return row;
  });
}
