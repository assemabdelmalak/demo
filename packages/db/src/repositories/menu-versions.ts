import { and, asc, desc, eq, isNull, lt, max, sql } from 'drizzle-orm';

import { type AvailabilitySchedule, type LocalizedText } from '@radd/shared';

import { menuCategories, menuVersions } from '../schema/menu.js';
import { restaurantFaq, restaurants } from '../schema/restaurants.js';
import { BaseTenantRepository } from '../tenant.js';

/** A published version without its snapshot: what the versions list and a publish answer show. */
export interface MenuVersionRow {
  id: string;
  version: number;
  snapshotHash: string;
  stats: Record<string, number>;
  aiContextTokens: number | null;
  publishedByUserId: string;
  publishedAt: Date;
}

export interface NewMenuVersion {
  /** Default: a new UUIDv7. The seed passes a fixed one (ADR-041). */
  id?: string | undefined;
  restaurantId: string;
  version: number;
  snapshot: Record<string, unknown>;
  snapshotHash: string;
  aiContextText: string;
  aiContextTokens: number;
  stats: Record<string, number>;
  publishedByUserId: string;
  publishedAt: Date;
}

/** The restaurant columns a snapshot is built from, with its status and published pointer. */
export type RestaurantDraftRow = Omit<
  typeof restaurants.$inferSelect,
  | 'organizationId'
  | 'slugChangedAt'
  | 'lbpRate'
  | 'requireStaffApproval'
  | 'lockNewJoinersDefault'
  | 'aiAssistantEnabled'
  | 'aiSettings'
  | 'createdAt'
  | 'updatedAt'
  | 'deletedAt'
>;

export interface CategoryDraftRow {
  id: string;
  name: LocalizedText;
  description: LocalizedText | null;
  isVisible: boolean;
  availabilitySchedule: AvailabilitySchedule | null;
}

const versionColumns = {
  id: menuVersions.id,
  version: menuVersions.version,
  snapshotHash: menuVersions.snapshotHash,
  stats: menuVersions.stats,
  aiContextTokens: menuVersions.aiContextTokens,
  publishedByUserId: menuVersions.publishedByUserId,
  publishedAt: menuVersions.publishedAt,
};

const restaurantColumns = {
  id: restaurants.id,
  slug: restaurants.slug,
  name: restaurants.name,
  description: restaurants.description,
  address: restaurants.address,
  city: restaurants.city,
  phone: restaurants.phone,
  whatsappNumber: restaurants.whatsappNumber,
  instagramHandle: restaurants.instagramHandle,
  logoAssetId: restaurants.logoAssetId,
  coverAssetId: restaurants.coverAssetId,
  theme: restaurants.theme,
  menuLayout: restaurants.menuLayout,
  timezone: restaurants.timezone,
  defaultLocale: restaurants.defaultLocale,
  enabledLocales: restaurants.enabledLocales,
  baseCurrency: restaurants.baseCurrency,
  showSecondaryCurrency: restaurants.showSecondaryCurrency,
  lbpRoundingStep: restaurants.lbpRoundingStep,
  lbpRoundingMode: restaurants.lbpRoundingMode,
  taxRateBps: restaurants.taxRateBps,
  taxInclusive: restaurants.taxInclusive,
  taxAppliesToService: restaurants.taxAppliesToService,
  serviceChargeBps: restaurants.serviceChargeBps,
  serviceChargeLabel: restaurants.serviceChargeLabel,
  orderingMode: restaurants.orderingMode,
  groupOrderingEnabled: restaurants.groupOrderingEnabled,
  openingHours: restaurants.openingHours,
  status: restaurants.status,
  publishedMenuVersionId: restaurants.publishedMenuVersionId,
};

/**
 * Published menu versions (DATA_MODEL §11, ADR-041) and the parts of the draft that no other
 * repository reads. A version is written once and never changed: the role may only select and
 * insert. Every query also names the organisation; RLS is the backstop.
 */
export class MenuVersionsRepository extends BaseTenantRepository {
  /**
   * The restaurant's settings, status and published pointer. `forUpdate` locks the row until the
   * transaction ends, so two publishes of one restaurant run one after the other.
   */
  async restaurant(
    restaurantId: string,
    { forUpdate = false }: { forUpdate?: boolean } = {},
  ): Promise<RestaurantDraftRow | undefined> {
    const query = this.tx
      .select(restaurantColumns)
      .from(restaurants)
      .where(
        and(
          eq(restaurants.organizationId, this.organizationId),
          eq(restaurants.id, restaurantId),
          isNull(restaurants.deletedAt),
        ),
      )
      .limit(1);
    const [row] = forUpdate ? await query.for('update') : await query;
    return row;
  }

  /** Live categories in menu order, hidden ones included, with what diners read of them. */
  async categories(restaurantId: string): Promise<CategoryDraftRow[]> {
    return this.tx
      .select({
        id: menuCategories.id,
        name: menuCategories.name,
        description: menuCategories.description,
        isVisible: menuCategories.isVisible,
        availabilitySchedule: menuCategories.availabilitySchedule,
      })
      .from(menuCategories)
      .where(
        and(
          eq(menuCategories.organizationId, this.organizationId),
          eq(menuCategories.restaurantId, restaurantId),
          isNull(menuCategories.deletedAt),
        ),
      )
      .orderBy(asc(menuCategories.position), asc(menuCategories.id));
  }

  /** The active FAQ entries in their order. */
  async faq(restaurantId: string): Promise<{ question: LocalizedText; answer: LocalizedText }[]> {
    return this.tx
      .select({ question: restaurantFaq.question, answer: restaurantFaq.answer })
      .from(restaurantFaq)
      .where(
        and(
          eq(restaurantFaq.organizationId, this.organizationId),
          eq(restaurantFaq.restaurantId, restaurantId),
          eq(restaurantFaq.isActive, true),
        ),
      )
      .orderBy(asc(restaurantFaq.position), asc(restaurantFaq.id));
  }

  /** One version with its stored snapshot. */
  async find(
    restaurantId: string,
    versionId: string,
  ): Promise<(MenuVersionRow & { snapshot: Record<string, unknown> }) | undefined> {
    const [row] = await this.tx
      .select({ ...versionColumns, snapshot: menuVersions.snapshot })
      .from(menuVersions)
      .where(
        and(
          eq(menuVersions.organizationId, this.organizationId),
          eq(menuVersions.restaurantId, restaurantId),
          eq(menuVersions.id, versionId),
        ),
      )
      .limit(1);
    return row;
  }

  /** The number the next version gets. Call with the restaurant row locked. */
  async nextNumber(restaurantId: string): Promise<number> {
    const [row] = await this.tx
      .select({ last: max(menuVersions.version) })
      .from(menuVersions)
      .where(
        and(
          eq(menuVersions.organizationId, this.organizationId),
          eq(menuVersions.restaurantId, restaurantId),
        ),
      );
    return (row?.last ?? 0) + 1;
  }

  async insert(version: NewMenuVersion): Promise<MenuVersionRow> {
    const [row] = await this.tx
      .insert(menuVersions)
      .values({ ...version, organizationId: this.organizationId })
      .returning(versionColumns);
    if (!row) throw new Error('menu version insert returned no row');
    return row;
  }

  /**
   * Points the restaurant at a version. The first publish makes a draft restaurant live; a
   * suspended one stays suspended (ADR-041), so publishing never lifts a suspension.
   */
  async point(restaurantId: string, versionId: string): Promise<void> {
    await this.tx
      .update(restaurants)
      .set({
        publishedMenuVersionId: versionId,
        status: sql`case when ${restaurants.status} = 'suspended' then ${restaurants.status} else 'live'::restaurant_status end`,
      })
      .where(
        and(eq(restaurants.organizationId, this.organizationId), eq(restaurants.id, restaurantId)),
      );
  }

  /** Every version, newest first. `hasMore` says whether another page follows. */
  async list(
    restaurantId: string,
    { before, limit }: { before?: number | undefined; limit: number },
  ): Promise<{ items: MenuVersionRow[]; hasMore: boolean }> {
    const rows = await this.tx
      .select(versionColumns)
      .from(menuVersions)
      .where(
        and(
          eq(menuVersions.organizationId, this.organizationId),
          eq(menuVersions.restaurantId, restaurantId),
          before === undefined ? undefined : lt(menuVersions.version, before),
        ),
      )
      .orderBy(desc(menuVersions.version))
      .limit(limit + 1);
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  }
}
