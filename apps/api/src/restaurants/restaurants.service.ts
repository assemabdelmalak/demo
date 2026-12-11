import { Injectable } from '@nestjs/common';

import {
  currentTenantScope,
  type RestaurantDetailRow,
  type RestaurantRow,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  type CreateRestaurantInput,
  DEFAULT_THEME_PRESET,
  DomainError,
  type ExchangeRateList,
  type ImageView,
  type ExchangeRateView,
  type ListExchangeRatesQuery,
  type ListRestaurantsQuery,
  type MemberActor,
  realtimeRooms,
  type RestaurantDetail,
  restaurantDetailSchema,
  type RestaurantList,
  restaurantSchema,
  restaurantSettingsChangedPayloadSchema,
  restaurantSettingsIssues,
  restaurantThemeSchema,
  type RestaurantView,
  type SetExchangeRateInput,
  type SlugAvailability,
  type UpdateRestaurantInput,
} from '@radd/shared';

import { AssetImagesService } from '../assets/asset-images.service';
import { AuditService } from '../audit/audit.service';
import { LiveAvailability } from '../availability/live-availability';
import { OutboxService } from '../outbox/outbox.service';
import { QueueProducer } from '../queues/queue-producer';

export function toRestaurantView(row: RestaurantRow): RestaurantView {
  return restaurantSchema.parse({ ...row, createdAt: row.createdAt.toISOString() });
}

/** Queues the PNG copy of a logo; a copy already queued or made in the last day is not redone. */
export async function enqueueLogoPng(
  queues: QueueProducer,
  organizationId: string,
  assetId: string,
): Promise<void> {
  await queues.enqueue(
    'image.logo_png',
    { assetId, organizationId },
    { jobId: `logo-png-${assetId}` },
  );
}

/** The images settings can attach; each is shown from the asset its ID names. */
const IMAGE_SETTINGS = ['logoAssetId', 'coverAssetId'] as const;

export function toRestaurantDetail(
  row: RestaurantDetailRow,
  images: ReadonlyMap<string, ImageView> = new Map(),
): RestaurantDetail {
  // Saved themes are validated; an older or hand-edited one falls back to the default preset
  // rather than failing every read of the restaurant.
  const theme = restaurantThemeSchema.safeParse(row.theme);
  const image = (assetId: string | null) => (assetId ? (images.get(assetId) ?? null) : null);
  return restaurantDetailSchema.parse({
    ...row,
    theme: theme.success ? theme.data : { preset: DEFAULT_THEME_PRESET },
    logo: image(row.logoAssetId),
    cover: image(row.coverAssetId),
    slugChangedAt: row.slugChangedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** JSON with sorted keys, so `{ en, ar }` and `{ ar, en }` compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

/** The settings in `patch` whose value differs from the restaurant's. */
function changedSettings(
  current: RestaurantDetail,
  patch: UpdateRestaurantInput,
): UpdateRestaurantInput {
  return Object.fromEntries(
    Object.entries(patch).filter(
      ([key, value]) => canonical(value) !== canonical(current[key as keyof RestaurantDetail]),
    ),
  );
}

function pick(view: RestaurantDetail, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, view[key as keyof RestaurantDetail]]));
}

/**
 * Restaurants and their settings (P2-T01, ADR-037). Every method runs inside the request's tenant
 * transaction, so a change, its audit entry and its outbox event commit together.
 */
@Injectable()
export class RestaurantsService {
  constructor(
    private readonly restaurants: RestaurantsRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly images: AssetImagesService,
    private readonly availability: LiveAvailability,
    private readonly queues: QueueProducer,
  ) {}

  /** The restaurant with its logo and cover as diners will see them. */
  private async detail(row: RestaurantDetailRow): Promise<RestaurantDetail> {
    return toRestaurantDetail(row, await this.images.views([row.logoAssetId, row.coverAssetId]));
  }

  async create(actor: MemberActor, input: CreateRestaurantInput): Promise<RestaurantView> {
    assertCan(actor, 'restaurant.create');
    const row = await this.restaurants.create(input);
    // Slugs are global; whose restaurant holds it is not ours to say.
    if (!row) throw new DomainError('SLUG_TAKEN', { detail: 'This slug is already taken' });
    const view = toRestaurantView(row);
    await this.audit.record(
      { action: 'restaurant.create', entityType: 'restaurant', entityId: row.id, after: view },
      { restaurantId: row.id },
    );
    return view;
  }

  async list(actor: MemberActor, query: ListRestaurantsQuery): Promise<RestaurantList> {
    assertCan(actor, 'restaurant.read');
    const { items, hasMore } = await this.restaurants.list(query);
    const last = items.at(-1);
    return {
      items: items.map(toRestaurantView),
      nextCursor: hasMore && last ? last.id : null,
    };
  }

  async read(actor: MemberActor, restaurantId: string): Promise<RestaurantDetail> {
    assertCan(actor, 'restaurant.read');
    const row = await this.restaurants.findDetail(restaurantId);
    if (!row) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    return this.detail(row);
  }

  /**
   * Saves the settings that changed. Diners see them at the next publish, because they are part
   * of the menu snapshot (ADR-037); so no realtime event is sent. The slug may change once.
   */
  async update(
    actor: MemberActor,
    restaurantId: string,
    patch: UpdateRestaurantInput,
  ): Promise<RestaurantDetail> {
    assertCan(actor, 'restaurant.update');
    // Locked until commit, so a concurrent update cannot also pass the slug and language checks.
    const row = await this.restaurants.findDetail(restaurantId, { forUpdate: true });
    if (!row) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    const before = await this.detail(row);

    const issues = restaurantSettingsIssues({
      defaultLocale: patch.defaultLocale ?? before.defaultLocale,
      enabledLocales: patch.enabledLocales ?? before.enabledLocales,
    });
    if (issues.length > 0) {
      throw new DomainError('VALIDATION_FAILED', {
        errors: issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      });
    }

    const changes = changedSettings(before, patch);
    const keys = Object.keys(changes);
    if (keys.length === 0) return before;
    // A newly attached image must be one of ours and processed; removing one (null) always works.
    for (const field of IMAGE_SETTINGS) {
      const assetId = changes[field];
      if (assetId) await this.images.assertAttachable(assetId, field);
    }

    const slugChanged = changes.slug !== undefined;
    if (changes.slug !== undefined) {
      if (row.slugChangedAt) {
        throw new DomainError('SLUG_LOCKED', {
          detail: 'The web address has already been changed once',
        });
      }
      if (!(await this.restaurants.isSlugAvailable(changes.slug))) {
        throw new DomainError('SLUG_TAKEN', { detail: 'This slug is already taken' });
      }
    }

    const result = await this.restaurants.update(restaurantId, changes, { slugChanged });
    if (result.status === 'slug_taken') {
      throw new DomainError('SLUG_TAKEN', { detail: 'This slug is already taken' });
    }
    if (result.status === 'not_found') {
      throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    }
    const after = await this.detail(result.row);
    const audited = slugChanged ? [...keys, 'slugChangedAt'] : keys;
    await this.audit.record(
      {
        action: 'restaurant.update',
        entityType: 'restaurant',
        entityId: restaurantId,
        before: pick(before, audited),
        after: pick(after, audited),
      },
      { restaurantId },
    );
    // The printed table tents need the new logo as PNG (ADR-043). Queued before the commit, like
    // an upload's processing: a job that runs first reads the same ready asset.
    if (changes.logoAssetId) {
      await enqueueLogoPng(this.queues, row.organizationId, changes.logoAssetId);
    }
    return after;
  }

  /**
   * Sets the LBP rate, effective now: the restaurant, a history entry, the audit entry and the
   * `restaurant.settings_changed` event, in one transaction. Diners get the rate at once, through
   * the availability payload the event makes them refetch (ADR-037).
   */
  async setExchangeRate(
    actor: MemberActor,
    restaurantId: string,
    { lbpRate }: SetExchangeRateInput,
  ): Promise<ExchangeRateView> {
    assertCan(actor, 'restaurant.update');
    const row = await this.restaurants.findDetail(restaurantId, { forUpdate: true });
    if (!row) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    const entry = await this.restaurants.setExchangeRate(restaurantId, {
      lbpRate,
      setByUserId: actor.userId,
    });
    if (!entry) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });

    await this.audit.record(
      {
        action: 'restaurant.exchange_rate.set',
        entityType: 'restaurant',
        entityId: restaurantId,
        before: { lbpRate: row.lbpRate },
        after: { lbpRate },
      },
      { restaurantId },
    );
    const scope = currentTenantScope();
    if (!scope) throw new Error('setExchangeRate needs the request transaction');
    // The public availability answer carries the rate: retire its cached copy before the event.
    this.availability.invalidateAfterCommit(restaurantId);
    await this.outbox.add(scope.tx, {
      type: 'restaurant.settings_changed',
      aggregate: { type: 'restaurant', id: restaurantId },
      rooms: [
        realtimeRooms.restaurantPublic(restaurantId),
        realtimeRooms.restaurantStaff(restaurantId),
      ],
      payload: restaurantSettingsChangedPayloadSchema.parse({
        restaurantId,
        fields: ['lbpRate'],
        lbpRate,
      }),
    });
    return toExchangeRateView(entry);
  }

  async listExchangeRates(
    actor: MemberActor,
    restaurantId: string,
    query: ListExchangeRatesQuery,
  ): Promise<ExchangeRateList> {
    assertCan(actor, 'restaurant.read');
    if (!(await this.restaurants.findById(restaurantId))) {
      throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    }
    const { items, hasMore } = await this.restaurants.listExchangeRates(restaurantId, query);
    const last = items.at(-1);
    return {
      items: items.map(toExchangeRateView),
      nextCursor: hasMore && last ? last.id : null,
    };
  }

  /** Whether a slug is free in every organisation; the caller's own restaurants hold theirs. */
  async slugAvailability(actor: MemberActor, slug: string): Promise<SlugAvailability> {
    assertCan(actor, 'restaurant.create');
    return { slug, available: await this.restaurants.isSlugAvailable(slug) };
  }
}

function toExchangeRateView(entry: {
  id: string;
  lbpRate: number;
  effectiveAt: Date;
  setByUserId: string | null;
}): ExchangeRateView {
  return { ...entry, effectiveAt: entry.effectiveAt.toISOString() };
}
