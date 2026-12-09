import { Inject, Injectable } from '@nestjs/common';

import { type AssetRow, AssetsRepository } from '@radd/db';
import {
  assertCan,
  assetSchema,
  type AssetView,
  DomainError,
  type MemberActor,
  type PresignAssetInput,
  type PresignedUpload,
  UPLOAD_URL_TTL_SECONDS,
  uploadRejection,
  type UploadRejectionReason,
  uuidv7,
} from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { QueueProducer } from '../queues/queue-producer';
import { OBJECT_STORAGE } from '../storage/storage.module';

const DETAIL: Record<UploadRejectionReason, string> = {
  type_not_allowed: 'This type of file is not accepted here',
  heic_not_supported: 'HEIC photos are not accepted; send a JPEG, PNG or WebP',
  too_large: 'This file is larger than the limit for its kind',
  not_uploaded: 'Nothing has been uploaded for this file yet',
  type_mismatch: 'The uploaded file is not of the declared type',
  size_mismatch: 'The uploaded file is not of the declared size',
};

function rejected(reason: UploadRejectionReason): DomainError {
  return new DomainError('UPLOAD_REJECTED', { detail: DETAIL[reason], extensions: { reason } });
}

/** `image/png; charset=binary` → `image/png`, as the presign normalised the declared type. */
function mediaType(value: string | null): string {
  return (value ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** Where originals wait for the worker: never public, since phone photos can carry a location. */
export function uploadKey(organizationId: string, assetId: string): string {
  return `uploads/${organizationId}/${assetId}`;
}

export function toAssetView(row: AssetRow, cdnUrl: string): AssetView {
  const base = cdnUrl.replace(/\/+$/, '');
  return assetSchema.parse({
    id: row.id,
    kind: row.kind,
    status: row.status,
    mime: row.mime,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    thumbhash: row.thumbhash,
    variants: row.variants.map((variant) => ({
      format: variant.format,
      width: variant.width,
      url: `${base}/${variant.key}`,
    })),
    failureReason: row.failureReason,
    originalFilename: row.originalFilename,
    createdAt: row.createdAt.toISOString(),
  });
}

/**
 * Uploads (P2-T02, ADR-040). The browser puts the file straight into the private bucket with a
 * presigned PUT; `complete` checks what arrived and queues the worker, which checks it again from
 * the bytes. Every method runs in the request's tenant transaction.
 */
@Injectable()
export class AssetsService {
  constructor(
    private readonly assets: AssetsRepository,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly queues: QueueProducer,
  ) {}

  async presign(actor: MemberActor, input: PresignAssetInput): Promise<PresignedUpload> {
    assertCan(actor, 'assets.manage');
    const reason = uploadRejection(input.kind, input.mime, input.bytes);
    if (reason) throw rejected(reason);

    const id = uuidv7();
    const row = await this.assets.create({
      id,
      kind: input.kind,
      bucket: this.env.S3_BUCKET_PRIVATE,
      storageKey: uploadKey(actor.organizationId, id),
      mime: input.mime,
      bytes: input.bytes,
      originalFilename: input.filename,
      uploadedByUserId: actor.userId,
    });
    const upload = await this.storage.presignPut({
      bucket: row.bucket,
      key: row.storageKey,
      contentType: row.mime,
      contentLength: row.bytes,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    });
    await this.audit.record({
      action: 'asset.create',
      entityType: 'asset',
      entityId: row.id,
      after: { kind: row.kind, mime: row.mime, bytes: row.bytes },
    });
    return {
      assetId: row.id,
      uploadUrl: upload.url,
      method: upload.method,
      headers: upload.headers,
      expiresAt: upload.expiresAt.toISOString(),
    };
  }

  /**
   * Checks the upload against what was declared and queues its processing. An object of another
   * size or type is deleted, so it is never processed; the member asks for a new upload. Safe to
   * repeat: the job ID is the asset's, and a processed asset is returned as it is.
   */
  async complete(actor: MemberActor, assetId: string): Promise<AssetView> {
    assertCan(actor, 'assets.manage');
    const row = await this.assets.findById(assetId);
    if (!row) throw new DomainError('NOT_FOUND', { detail: 'File not found' });
    if (row.status !== 'pending') return toAssetView(row, this.env.CDN_PUBLIC_URL);

    const stored = await this.storage.head(row.bucket, row.storageKey);
    if (!stored) throw rejected('not_uploaded');
    const mismatch: UploadRejectionReason | null =
      stored.contentLength !== row.bytes
        ? 'size_mismatch'
        : mediaType(stored.contentType) !== row.mime
          ? 'type_mismatch'
          : null;
    if (mismatch) {
      await this.storage.delete(row.bucket, row.storageKey);
      throw rejected(mismatch);
    }

    // Queued before the transaction commits: if Valkey is down the request fails and can be
    // retried. A job that runs before the commit finds the same row and object, so nothing is lost.
    await this.queues.enqueue(
      'image.process',
      { assetId: row.id, organizationId: row.organizationId },
      { jobId: `asset-${row.id}` },
    );
    await this.audit.record({
      action: 'asset.complete',
      entityType: 'asset',
      entityId: row.id,
      after: { kind: row.kind, mime: row.mime, bytes: row.bytes },
    });
    return toAssetView(row, this.env.CDN_PUBLIC_URL);
  }

  async read(actor: MemberActor, assetId: string): Promise<AssetView> {
    assertCan(actor, 'assets.manage');
    const row = await this.assets.findById(assetId);
    if (!row) throw new DomainError('NOT_FOUND', { detail: 'File not found' });
    return toAssetView(row, this.env.CDN_PUBLIC_URL);
  }
}
