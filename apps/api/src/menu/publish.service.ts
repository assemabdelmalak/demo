import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';

import {
  currentTenantScope,
  type DbHandle,
  type MenuVersionRow,
  MenuVersionsRepository,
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
  type MenuPreviewCreated,
  menuPublishedPayloadSchema,
  type MenuVersionList,
  type MenuVersionView,
  type PublishMenuResult,
  realtimeRooms,
  type SnapshotStats,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { DB } from '../db/db.module';
import { OutboxService } from '../outbox/outbox.service';
import { VALKEY } from '../valkey/valkey.module';
import { DinerRevalidator } from './diner-revalidator';
import { MenuPreviewStore } from './menu-preview.store';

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
 * instant and two simultaneous publishes become the next two versions. The audit entry and the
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
  ) {}

  async publish(actor: MemberActor, restaurantId: string): Promise<PublishMenuResult> {
    assertCan(actor, 'menu.publish');
    return withSnapshotTransaction(this.handle.db, actor.organizationId, async (tx) => {
      const result = await publishMenuVersion({ restaurantId, publishedByUserId: actor.userId });
      if (result.outcome === 'not_found') throw restaurantNotFound();
      if (result.outcome === 'empty') throw new DomainError('MENU_EMPTY');
      // Only the seed asks to skip an unchanged menu; a member's publish always publishes.
      if (result.outcome === 'unchanged') throw new Error('unexpected unchanged publish');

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

  /** Stores the draft as it would publish now for an hour, behind a random link. */
  async createPreview(actor: MemberActor, restaurantId: string): Promise<MenuPreviewCreated> {
    assertCan(actor, 'menu.edit');
    const draft = await withSnapshotTransaction(this.handle.db, actor.organizationId, () =>
      buildDraftSnapshot(restaurantId),
    );
    if (!draft) throw restaurantNotFound();
    return this.previews.create(draft.content);
  }
}
