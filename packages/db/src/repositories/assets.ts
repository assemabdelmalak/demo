import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { type AssetFailureReason, type AssetKind } from '@radd/shared';

import { type AssetVariant, assets } from '../schema/restaurants.js';
import { BaseTenantRepository } from '../tenant.js';

export type AssetRow = Omit<typeof assets.$inferSelect, 'deletedAt'>;

export interface NewAsset {
  /** Chosen by the caller, because the storage key is made from it (ADR-040). */
  id: string;
  kind: AssetKind;
  bucket: string;
  storageKey: string;
  mime: string;
  bytes: number;
  originalFilename: string;
  /** Null for files the platform adds itself, such as the seed's photos. */
  uploadedByUserId: string | null;
}

const columns = {
  id: assets.id,
  organizationId: assets.organizationId,
  kind: assets.kind,
  bucket: assets.bucket,
  storageKey: assets.storageKey,
  mime: assets.mime,
  bytes: assets.bytes,
  width: assets.width,
  height: assets.height,
  thumbhash: assets.thumbhash,
  variants: assets.variants,
  pageCount: assets.pageCount,
  status: assets.status,
  failureReason: assets.failureReason,
  originalFilename: assets.originalFilename,
  uploadedByUserId: assets.uploadedByUserId,
  createdAt: assets.createdAt,
};

export type { AssetVariant };

/** What processing found out about an image; other kinds are ready with none of it. */
export interface ProcessedAsset {
  width: number | null;
  height: number | null;
  thumbhash: string | null;
  variants: AssetVariant[];
  /** Pages an import reads from it; null for a file that is not a menu. */
  pageCount?: number | null;
  /** The clean copy that takes the original's place (a menu page, ADR-076). */
  copy?: Pick<AssetRow, 'storageKey' | 'mime' | 'bytes'>;
}

/**
 * Uploaded files of the current tenant (DATA_MODEL §4). Rows start `pending`; the worker marks
 * them `ready` or `failed` (P2-T02.b). Every query also names the organisation; RLS is the
 * backstop.
 */
export class AssetsRepository extends BaseTenantRepository {
  async create(input: NewAsset): Promise<AssetRow> {
    const [row] = await this.tx
      .insert(assets)
      .values({ ...input, organizationId: this.organizationId, status: 'pending' })
      .returning(columns);
    if (!row) throw new Error('asset insert returned no row');
    return row;
  }

  /**
   * The images among `assetIds` that can be shown: processed (`ready`, with their size) and not
   * deleted. Others are left out, so a caller shows nothing rather than a broken image.
   */
  async findReadyImages(assetIds: readonly string[]): Promise<AssetRow[]> {
    if (assetIds.length === 0) return [];
    return this.tx
      .select(columns)
      .from(assets)
      .where(
        and(
          inArray(assets.id, [...assetIds]),
          eq(assets.organizationId, this.organizationId),
          eq(assets.kind, 'image'),
          eq(assets.status, 'ready'),
          isNotNull(assets.width),
          isNotNull(assets.height),
          isNull(assets.deletedAt),
        ),
      );
  }

  async findById(assetId: string): Promise<AssetRow | undefined> {
    const [row] = await this.tx
      .select(columns)
      .from(assets)
      .where(
        and(
          eq(assets.id, assetId),
          eq(assets.organizationId, this.organizationId),
          isNull(assets.deletedAt),
        ),
      )
      .limit(1);
    return row;
  }

  /**
   * Marks a pending asset processed. Only a `pending` row changes, so a late or repeated run can
   * never undo another outcome; `undefined` when there was nothing to change.
   */
  async markReady(
    assetId: string,
    { copy, ...processed }: ProcessedAsset,
  ): Promise<AssetRow | undefined> {
    const [row] = await this.tx
      .update(assets)
      .set({ ...processed, ...copy, status: 'ready', failureReason: null })
      .where(this.pending(assetId))
      .returning(columns);
    return row;
  }

  /** Marks a pending asset failed, with the reason; `undefined` when it was not pending. */
  async markFailed(assetId: string, reason: AssetFailureReason): Promise<AssetRow | undefined> {
    const [row] = await this.tx
      .update(assets)
      .set({ status: 'failed', failureReason: reason })
      .where(this.pending(assetId))
      .returning(columns);
    return row;
  }

  private pending(assetId: string) {
    return and(
      eq(assets.id, assetId),
      eq(assets.organizationId, this.organizationId),
      eq(assets.status, 'pending'),
      isNull(assets.deletedAt),
    );
  }
}
