import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';

import {
  currentTenantScope,
  type DbHandle,
  type MenuVersionRow,
  MenuVersionsRepository,
  RestaurantsRepository,
  publishMenuVersion,
  summarizeDraft,
  withSnapshotTransaction,
  buildDraftSnapshot,
} from '@radd/db';
import {
  assertCan,
  DomainError,
  type ListMenuVersionsQuery,
  type MemberActor,
  menuCache,
  type MenuDraftSummary,
  MAX_OPEN_MENU_PREVIEWS,
  type MenuPreviewCreated,
  type MenuPreviewLink,
  type MenuPreviewLinkList,
  menuPublishedPayloadSchema,
  type MenuVersionList,
  type MenuVersionView,
  type PublishMenuResult,
  realtimeRooms,
  type SnapshotStats,
  uuidv7,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { LiveAvailability } from '../availability/live-availability';
import { DB } from '../db/db.module';
import { OutboxService } from '../outbox/outbox.service';
import { VALKEY } from '../valkey/valkey.module';
import { DinerRevalidator } from './diner-revalidator';
import { MenuPreviewStore, newPreviewToken } from './menu-preview.store';

const restaurantNotFound = () => new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });

/** Stats as stored; a version written before a count existed reads it as 0. */
function statsOf(stored: Record<string, number>): SnapshotStats {
  return {
    items: stored.items ?? 0,
    categories: stored.categories ?? 0,
    unconfirmedAllergenItems: stored.unconfirmedAllergenItems ?? 0,
    missingTranslations: stored.missingTranslations ?? 0,
  };
}

/** A link as listed: never its token, which only its creator received. */
function toLinkView(link: MenuPreviewLink): MenuPreviewLink {
  return {
    id: link.id,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    createdByUserId: link.createdByUserId,
  };
}

function toVersionView(row: MenuVersionRow, currentId: string | null): MenuVersionView {
  return {
    id: row.id,
    version: row.version,
    snapshotHash: row.snapshotHash,
    stats: statsOf(row.stats),
    publishedAt: row.publishedAt.toISOString(),
    publishedByUserId: row.publishedByUserId,
    current: row.id === currentId,
  };
}

/**
 * Publishing the menu (P2-T08, ADR-041). A publish runs in the request, in a `repeatable read`
 * transaction of its own retried once on a serialisation failure, so the snapshot comes from one
 * instant. A draft identical to the published version is refused (`NOTHING_TO_PUBLISH`), so of
 * two simultaneous publishes of one change the second finds nothing left. The audit entry and the
 * `menu.published` event commit with the version. After the commit the cached pointer is
 * cleared, the event goes out, and the diner is asked to revalidate; none of these can fail the
 * publish, because the version is already durable.
 */
@Injectable()
export class PublishService {
  private readonly logger = new Logger(PublishService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly versions: MenuVersionsRepository,
    private readonly previews: MenuPreviewStore,
    private readonly revalidator: DinerRevalidator,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly availability: LiveAvailability,
  ) {}

  async publish(actor: MemberActor, restaurantId: string): Promise<PublishMenuResult> {
    assertCan(actor, 'menu.publish');
    return withSnapshotTransaction(this.handle.db, actor.organizationId, async (tx) => {
      const result = await publishMenuVersion({ restaurantId, publishedByUserId: actor.userId });
      if (result.outcome === 'not_found') throw restaurantNotFound();
      if (result.outcome === 'empty') throw new DomainError('MENU_EMPTY');
      if (result.outcome === 'unchanged') {
        throw new DomainError('NOTHING_TO_PUBLISH', {
          detail: `Diners already see this menu as version ${String(result.version.version)}`,
        });
      }

      const { version } = result;
      await this.audit.record(
        {
          action: 'menu.publish',
          entityType: 'menu_version',
          entityId: version.id,
          after: {
            version: version.version,
            previousVersion: result.previousVersion,
            snapshotHash: version.snapshotHash,
            stats: result.stats,
          },
        },
        { restaurantId },
      );

      const scope = currentTenantScope();
      if (!scope) throw new Error('publish needs its tenant transaction');
      // Cleared before the event is sent, so a diner who refetches on it gets the new pointer.
      scope.afterCommit(() => this.clearPointer(restaurantId));
      // The availability answer belongs to a version (its dishes, schedules and timezone).
      this.availability.invalidateAfterCommit(restaurantId);
      await this.outbox.add(tx, {
        type: 'menu.published',
        aggregate: { type: 'restaurant', id: restaurantId },
        rooms: [
          realtimeRooms.restaurantPublic(restaurantId),
          realtimeRooms.restaurantStaff(restaurantId),
        ],
        payload: menuPublishedPayloadSchema.parse({ version: version.version }),
      });
      scope.afterCommit(() => this.revalidator.revalidate([menuCache.tag(restaurantId)]));

      return {
        version: toVersionView(version, version.id),
        previousVersion: result.previousVersion,
        stats: result.stats,
        diff: result.diff,
      };
    });
  }

  private async clearPointer(restaurantId: string): Promise<void> {
    try {
      await this.valkey.del(menuCache.pointerKey(restaurantId));
    } catch (error) {
      this.logger.warn(
        { err: error instanceof Error ? { name: error.name, message: error.message } : error },
        'could not clear the cached menu pointer; it expires within 15 s',
      );
    }
  }

  /** What publishing now would change, read from one instant like a publish. */
  async draftSummary(actor: MemberActor, restaurantId: string): Promise<MenuDraftSummary> {
    assertCan(actor, 'menu.read');
    const summary = await withSnapshotTransaction(this.handle.db, actor.organizationId, () =>
      summarizeDraft(restaurantId),
    );
    if (!summary) throw restaurantNotFound();
    const currentId = summary.current?.id ?? null;
    return {
      restaurantStatus: summary.restaurantStatus,
      current: summary.current ? toVersionView(summary.current, currentId) : null,
      draft: {
        snapshotHash: summary.draft.hash,
        stats: summary.draft.stats,
        diff: summary.draft.diff,
        requiredChoiceSoldOut: summary.draft.requiredChoiceSoldOut,
      },
      unpublishedChanges: summary.unpublishedChanges,
    };
  }

  /** Published versions, newest first; the cursor is the last version number of a page. */
  async listVersions(
    actor: MemberActor,
    restaurantId: string,
    query: ListMenuVersionsQuery,
  ): Promise<MenuVersionList> {
    assertCan(actor, 'menu.read');
    const restaurant = await this.versions.restaurant(restaurantId);
    if (!restaurant) throw restaurantNotFound();
    const { items, hasMore } = await this.versions.list(restaurantId, {
      before: query.cursor === undefined ? undefined : Number(query.cursor),
      limit: query.limit,
    });
    const last = items.at(-1);
    return {
      items: items.map((row) => toVersionView(row, restaurant.publishedMenuVersionId)),
      nextCursor: hasMore && last ? String(last.version) : null,
    };
  }

  /**
   * Stores the draft as it would publish now for an hour, behind a random link, and audits it.
   * The ID and token are chosen before the transaction, so its one retry rewrites the same link.
   * A restaurant keeps at most `MAX_OPEN_MENU_PREVIEWS` open links: each is a way into the draft.
   */
  async createPreview(actor: MemberActor, restaurantId: string): Promise<MenuPreviewCreated> {
    assertCan(actor, 'menu.edit');
    const id = uuidv7();
    const token = newPreviewToken();
    return withSnapshotTransaction(this.handle.db, actor.organizationId, async () => {
      const draft = await buildDraftSnapshot(restaurantId);
      // The rate is not part of a snapshot (it is live, ADR-037); the preview keeps today's.
      const settings = await new RestaurantsRepository().findDetail(restaurantId);
      if (!draft || !settings) throw restaurantNotFound();
      const others = (await this.previews.open(restaurantId)).filter((link) => link.id !== id);
      // Two links made at the same instant can both pass this check; the cap is a guard against
      // a runaway client, not an exact count.
      if (others.length >= MAX_OPEN_MENU_PREVIEWS) throw new DomainError('PREVIEW_LIMIT');
      // Audited first: if the link cannot be stored, the entry rolls back with the transaction.
      await this.audit.record(
        { action: 'menu.preview.create', entityType: 'menu_preview', entityId: id },
        { restaurantId },
      );
      return this.previews.create({
        restaurantId,
        id,
        token,
        snapshot: draft.content,
        lbpRate: settings.lbpRate,
        createdByUserId: actor.userId,
      });
    });
  }

  /** The restaurant's open preview links, newest first, without their tokens. */
  async listPreviews(actor: MemberActor, restaurantId: string): Promise<MenuPreviewLinkList> {
    assertCan(actor, 'menu.edit');
    // The keys carry no tenant: the restaurant is checked under its tenant first.
    if (!(await this.versions.restaurant(restaurantId))) throw restaurantNotFound();
    return { items: (await this.previews.open(restaurantId)).map(toLinkView) };
  }

  /**
   * Cancels an open preview link: its draft is deleted at once, so the link answers
   * `PREVIEW_EXPIRED` from then on. A link that has already expired or been cancelled is
   * already what the caller wants, so that answers 204 too, with nothing audited.
   */
  async cancelPreview(actor: MemberActor, restaurantId: string, id: string): Promise<void> {
    assertCan(actor, 'menu.edit');
    if (!(await this.versions.restaurant(restaurantId))) throw restaurantNotFound();
    const link = await this.previews.find(restaurantId, id);
    if (!link) return;
    // Audited first: if the link cannot be deleted, the entry rolls back with the request.
    await this.audit.record({
      action: 'menu.preview.cancel',
      entityType: 'menu_preview',
      entityId: id,
      before: toLinkView(link),
    });
    await this.previews.cancel(restaurantId, link);
  }
}
