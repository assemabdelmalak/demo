import { and, asc, desc, eq, getTableColumns, gt, isNull, lt, or, sql } from 'drizzle-orm';

import {
  type Currency,
  initialEnabledLocales,
  type Locale,
  type LocalizedText,
  type UpdateRestaurantInput,
} from '@radd/shared';

import { isRestaurantSlugAvailable } from '../restaurant-queries.js';
import { exchangeRateHistory, restaurants } from '../schema/restaurants.js';
import { BaseTenantRepository } from '../tenant.js';

export interface RestaurantRow {
  id: string;
  organizationId: string;
  slug: string;
  name: LocalizedText;
  status: (typeof restaurants.$inferSelect)['status'];
  defaultLocale: (typeof restaurants.$inferSelect)['defaultLocale'];
  timezone: string;
  createdAt: Date;
}

/** Every column the console's settings read; AI settings and assets have their own endpoints. */
export type RestaurantDetailRow = Omit<
  typeof restaurants.$inferSelect,
  | 'aiAssistantEnabled'
  | 'aiSettings'
  | 'logoAssetId'
  | 'coverAssetId'
  | 'publishedMenuVersionId'
  | 'deletedAt'
>;

export interface ExchangeRateRow {
  id: string;
  lbpRate: number;
  effectiveAt: Date;
  setByUserId: string | null;
}

/** The outcome of an update that may change the slug. */
export type RestaurantUpdateResult =
  | { status: 'updated'; row: RestaurantDetailRow }
  | { status: 'not_found' }
  | { status: 'slug_taken' };

const columns = {
  id: restaurants.id,
  organizationId: restaurants.organizationId,
  slug: restaurants.slug,
  name: restaurants.name,
  status: restaurants.status,
  defaultLocale: restaurants.defaultLocale,
  timezone: restaurants.timezone,
  createdAt: restaurants.createdAt,
};

const {
  aiAssistantEnabled: _ai,
  aiSettings: _aiSettings,
  logoAssetId: _logo,
  coverAssetId: _cover,
  publishedMenuVersionId: _published,
  deletedAt: _deleted,
  ...detailColumns
} = getTableColumns(restaurants);

const rateColumns = {
  id: exchangeRateHistory.id,
  lbpRate: exchangeRateHistory.lbpRate,
  effectiveAt: exchangeRateHistory.effectiveAt,
  setByUserId: exchangeRateHistory.setByUserId,
};

/** Postgres `unique_violation`, as thrown directly or wrapped by Drizzle. */
function isUniqueViolation(error: unknown): boolean {
  const code = (value: unknown) =>
    typeof value === 'object' && value !== null && 'code' in value ? value.code : undefined;
  return (
    code(error) === '23505' ||
    (error instanceof Error && error.cause !== undefined && code(error.cause) === '23505')
  );
}

/**
 * Restaurants of the current tenant. Every query also names the organisation explicitly, so a
 * missing policy would still not leak rows; RLS is the backstop for a query that forgets.
 */
export class RestaurantsRepository extends BaseTenantRepository {
  /**
   * A draft restaurant with default settings. Undefined when the slug is taken by any restaurant,
   * in any organisation: the unique index answers before RLS, and nothing about the owner of the
   * slug is read.
   */
  async create(input: {
    name: LocalizedText;
    slug: string;
    defaultLocale?: Locale;
    baseCurrency?: Currency;
  }): Promise<RestaurantRow | undefined> {
    const defaultLocale = input.defaultLocale ?? 'en';
    const [row] = await this.tx
      .insert(restaurants)
      .values({
        organizationId: this.organizationId,
        name: input.name,
        slug: input.slug,
        defaultLocale,
        enabledLocales: initialEnabledLocales(defaultLocale),
        baseCurrency: input.baseCurrency ?? 'USD',
      })
      .onConflictDoNothing({ target: restaurants.slug })
      .returning(columns);
    return row;
  }

  async findById(restaurantId: string): Promise<RestaurantRow | undefined> {
    const [row] = await this.tx
      .select(columns)
      .from(restaurants)
      .where(this.live(restaurantId))
      .limit(1);
    return row;
  }

  /**
   * Every setting of one restaurant. `forUpdate` locks the row until the transaction ends, so
   * two concurrent updates cannot both pass the checks made on what they read (the slug rule).
   */
  async findDetail(
    restaurantId: string,
    { forUpdate = false }: { forUpdate?: boolean } = {},
  ): Promise<RestaurantDetailRow | undefined> {
    const query = this.tx
      .select(detailColumns)
      .from(restaurants)
      .where(this.live(restaurantId))
      .limit(1);
    const [row] = forUpdate ? await query.for('update') : await query;
    return row;
  }

  /**
   * Writes the given settings. `slugChanged` also stamps `slug_changed_at`, which locks the slug
   * (ADR-037). A slug that another restaurant took meanwhile answers `slug_taken`; the write runs
   * in a savepoint so that answer leaves the request's transaction usable.
   */
  async update(
    restaurantId: string,
    patch: UpdateRestaurantInput,
    { slugChanged }: { slugChanged: boolean },
  ): Promise<RestaurantUpdateResult> {
    try {
      const [row] = await this.tx.transaction((savepoint) =>
        savepoint
          .update(restaurants)
          .set({ ...patch, ...(slugChanged ? { slugChangedAt: sql`now()` } : {}) })
          .where(this.live(restaurantId))
          .returning(detailColumns),
      );
      return row ? { status: 'updated', row } : { status: 'not_found' };
    } catch (error) {
      if (slugChanged && isUniqueViolation(error)) return { status: 'slug_taken' };
      throw error;
    }
  }

  /**
   * Sets the exchange rate effective now: the restaurant row and a history entry, in the
   * caller's transaction. Undefined when the restaurant does not exist here.
   */
  async setExchangeRate(
    restaurantId: string,
    { lbpRate, setByUserId }: { lbpRate: number; setByUserId: string | null },
  ): Promise<ExchangeRateRow | undefined> {
    const [updated] = await this.tx
      .update(restaurants)
      .set({ lbpRate })
      .where(this.live(restaurantId))
      .returning({ id: restaurants.id });
    if (!updated) return undefined;
    const [entry] = await this.tx
      .insert(exchangeRateHistory)
      .values({
        organizationId: this.organizationId,
        restaurantId,
        lbpRate,
        effectiveAt: sql`now()`,
        setByUserId,
      })
      .returning(rateColumns);
    return entry;
  }

  /** The rate history, newest first. `hasMore` says whether another page follows. */
  async listExchangeRates(
    restaurantId: string,
    { cursor, limit }: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: ExchangeRateRow[]; hasMore: boolean }> {
    const scoped = and(
      eq(exchangeRateHistory.organizationId, this.organizationId),
      eq(exchangeRateHistory.restaurantId, restaurantId),
    );
    let after: ReturnType<typeof and>;
    if (cursor) {
      const [from] = await this.tx
        .select({ effectiveAt: exchangeRateHistory.effectiveAt, id: exchangeRateHistory.id })
        .from(exchangeRateHistory)
        .where(and(scoped, eq(exchangeRateHistory.id, cursor)))
        .limit(1);
      if (!from) return { items: [], hasMore: false };
      after = or(
        lt(exchangeRateHistory.effectiveAt, from.effectiveAt),
        and(
          eq(exchangeRateHistory.effectiveAt, from.effectiveAt),
          lt(exchangeRateHistory.id, from.id),
        ),
      );
    }
    const rows = await this.tx
      .select(rateColumns)
      .from(exchangeRateHistory)
      .where(and(scoped, after))
      .orderBy(desc(exchangeRateHistory.effectiveAt), desc(exchangeRateHistory.id))
      .limit(limit + 1);
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  }

  /** Whether no restaurant in any organisation holds `slug` (ADR-037, `isRestaurantSlugAvailable`). */
  isSlugAvailable(slug: string): Promise<boolean> {
    return isRestaurantSlugAvailable(this.tx, slug);
  }

  /** One page in creation order (UUIDv7). `hasMore` says whether another page follows. */
  async list({
    cursor,
    limit,
  }: {
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: RestaurantRow[]; hasMore: boolean }> {
    const rows = await this.tx
      .select(columns)
      .from(restaurants)
      .where(
        and(
          eq(restaurants.organizationId, this.organizationId),
          isNull(restaurants.deletedAt),
          cursor ? gt(restaurants.id, cursor) : undefined,
        ),
      )
      .orderBy(asc(restaurants.id))
      .limit(limit + 1);
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  }

  /** This organisation's restaurant, unless deleted. */
  private live(restaurantId: string) {
    return and(
      eq(restaurants.organizationId, this.organizationId),
      eq(restaurants.id, restaurantId),
      isNull(restaurants.deletedAt),
    );
  }
}
