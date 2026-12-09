import { and, eq, isNull } from 'drizzle-orm';

import { type AssetKind } from '@radd/shared';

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
  uploadedByUserId: string;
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
  status: assets.status,
  originalFilename: assets.originalFilename,
  uploadedByUserId: assets.uploadedByUserId,
  createdAt: assets.createdAt,
};

export type { AssetVariant };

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
}
