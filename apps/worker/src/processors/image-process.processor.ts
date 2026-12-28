import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

import {
  type AssetRow,
  AssetsRepository,
  type AssetVariant,
  type DbHandle,
  withTenant,
} from '@radd/db';
import {
  ASSET_UPLOAD_RULES,
  type AssetFailureReason,
  csvParts,
  decodeCsv,
  menuPageKey,
  QUEUES,
  UPLOADABLE_ASSET_KINDS,
  type UploadableAssetKind,
} from '@radd/shared';
import { type ObjectStorage, ObjectTooLargeError } from '@radd/storage';

import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { matchesDeclaredType } from '../images/file-signature';
import { processMenuPage } from '../images/menu-page';
import { AssetRejection, processImage } from '../images/process-image';
import { deleteMenuFile } from '../imports/menu-files';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { ReportingWorkerHost } from './reporting-worker-host';

export type ImageProcessOutcome =
  | { outcome: 'ready'; variants: number }
  | { outcome: 'failed'; reason: AssetFailureReason }
  | { outcome: 'skipped' };

/** Variants never change under their key (ARCHITECTURE §11), so the CDN and browsers keep them. */
const VARIANT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const CONTENT_TYPES = { avif: 'image/avif', webp: 'image/webp' } as const;

/** Where a variant is served from: `{orgId}/{assetId}/{width}.{format}` in the public bucket. */
export function variantKey(
  asset: Pick<AssetRow, 'organizationId' | 'id'>,
  width: number,
  format: string,
) {
  return `${asset.organizationId}/${asset.id}/${String(width)}.${format}`;
}

const isUploadable = (kind: string): kind is UploadableAssetKind =>
  (UPLOADABLE_ASSET_KINDS as readonly string[]).includes(kind);

/** Whether this attempt is the job's last: `attemptsMade` counts the attempts that already failed. */
const isLastAttempt = (job: Job) => job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

/**
 * `image.process` (P2-T02.b, ADR-040): checks a completed upload from its bytes and publishes it.
 * Images become AVIF and WebP variants in the public bucket plus a thumbhash; PDFs and
 * spreadsheets only get the byte check. The asset ends `ready`, or `failed` with a reason the
 * console shows. The original stays in the private bucket.
 *
 * A `menu_page` never gets a public copy (ADR-076): a clean private JPEG takes the original's place
 * and the original is deleted, also when the page is refused. A CSV file is counted in parts.
 *
 * Safe to run twice: only a `pending` asset is processed and variant keys are fixed. A storage or
 * database error is retried with the queue's backoff; after the last attempt the asset is failed
 * as `processing_failed` so the console stops waiting.
 */
@Processor('image.process', { concurrency: QUEUES['image.process'].concurrency })
export class ImageProcessProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(ImageProcessProcessor.name);
  private readonly assets = new AssetsRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {
    super();
  }

  async process(job: Job): Promise<ImageProcessOutcome> {
    const parsed = QUEUES['image.process'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid image.process payload');
    const { assetId, organizationId } = parsed.data;
    try {
      return await this.run(organizationId, assetId);
    } catch (error) {
      if (isLastAttempt(job)) {
        await this.fail(organizationId, assetId, 'processing_failed').catch(() => undefined);
        await this.discardOriginal(organizationId, assetId).catch(() => undefined);
      }
      throw error;
    }
  }

  private async run(organizationId: string, assetId: string): Promise<ImageProcessOutcome> {
    // Read in the payload's organisation: Row Level Security hides any other organisation's asset.
    const asset = await withTenant(this.handle.db, organizationId, () =>
      this.assets.findById(assetId),
    );
    if (!asset) return { outcome: 'skipped' };
    if (asset.status !== 'pending') {
      // An attempt that ended before the original of a menu page was gone finishes that here.
      await this.discardOriginal(organizationId, assetId);
      return { outcome: 'skipped' };
    }
    const outcome = await this.runPending(asset);
    await this.discardOriginal(organizationId, assetId);
    return outcome;
  }

  /**
   * Once a menu page is `ready` or `failed`, its original goes: a phone photo can carry the place
   * it was taken and more than the menu (ADR-076). Does nothing for other kinds.
   */
  private async discardOriginal(organizationId: string, assetId: string): Promise<void> {
    const asset = await withTenant(this.handle.db, organizationId, () =>
      this.assets.findById(assetId),
    );
    if (asset?.kind !== 'menu_page' || asset.status === 'pending') return;
    await deleteMenuFile(this.storage, asset, asset.status === 'ready' ? [asset.storageKey] : []);
  }

  private async runPending(asset: AssetRow): Promise<ImageProcessOutcome> {
    const { id: assetId, organizationId } = asset;
    if (!isUploadable(asset.kind)) return this.fail(organizationId, assetId, 'type_mismatch');

    let bytes: Uint8Array | null;
    try {
      bytes = await this.storage.get(
        asset.bucket,
        asset.storageKey,
        ASSET_UPLOAD_RULES[asset.kind].maxBytes,
      );
    } catch (error) {
      if (error instanceof ObjectTooLargeError)
        return this.fail(organizationId, assetId, 'too_large');
      throw error;
    }
    if (!bytes) return this.fail(organizationId, assetId, 'missing');
    if (bytes.byteLength !== asset.bytes)
      return this.fail(organizationId, assetId, 'size_mismatch');
    if (!matchesDeclaredType(asset.mime, bytes)) {
      return this.fail(organizationId, assetId, 'type_mismatch');
    }

    if (asset.kind === 'menu_page') return this.keepMenuPage(asset, bytes);
    if (asset.kind !== 'image') {
      const pageCount = asset.mime === 'text/csv' ? csvParts(decodeCsv(bytes))?.length : null;
      if (pageCount === undefined) return this.fail(organizationId, assetId, 'unreadable');
      await withTenant(this.handle.db, organizationId, () =>
        this.assets.markReady(assetId, {
          width: null,
          height: null,
          thumbhash: null,
          variants: [],
          pageCount,
        }),
      );
      return { outcome: 'ready', variants: 0 };
    }

    let image;
    try {
      image = await processImage(bytes, asset.mime);
    } catch (error) {
      if (error instanceof AssetRejection) return this.fail(organizationId, assetId, error.reason);
      throw error;
    }

    // Variants first, then the row: a crash in between leaves the asset pending and the retry
    // overwrites the same keys.
    const variants: AssetVariant[] = await Promise.all(
      image.variants.map(async (variant) => {
        const key = variantKey(asset, variant.width, variant.format);
        await this.storage.put({
          bucket: this.env.S3_BUCKET_PUBLIC,
          key,
          body: variant.body,
          contentType: CONTENT_TYPES[variant.format],
          cacheControl: VARIANT_CACHE_CONTROL,
        });
        return {
          format: variant.format,
          width: variant.width,
          key,
          bytes: variant.body.byteLength,
        };
      }),
    );
    await withTenant(this.handle.db, organizationId, () =>
      this.assets.markReady(assetId, {
        width: image.width,
        height: image.height,
        thumbhash: image.thumbhash,
        variants,
      }),
    );
    this.logger.debug({ assetId, variants: variants.length }, 'image processed');
    return { outcome: 'ready', variants: variants.length };
  }

  /** The clean copy first, then the row: a crash in between only writes the same copy again. */
  private async keepMenuPage(asset: AssetRow, bytes: Uint8Array): Promise<ImageProcessOutcome> {
    let page;
    try {
      page = await processMenuPage(bytes, asset.mime);
    } catch (error) {
      if (error instanceof AssetRejection) {
        return this.fail(asset.organizationId, asset.id, error.reason);
      }
      throw error;
    }
    const copy = {
      storageKey: menuPageKey(asset.organizationId, asset.id),
      mime: 'image/jpeg',
      bytes: page.body.byteLength,
    };
    await this.storage.put({
      bucket: asset.bucket,
      key: copy.storageKey,
      body: page.body,
      contentType: copy.mime,
    });
    await withTenant(this.handle.db, asset.organizationId, () =>
      this.assets.markReady(asset.id, {
        width: page.width,
        height: page.height,
        thumbhash: null,
        variants: [],
        pageCount: 1,
        copy,
      }),
    );
    return { outcome: 'ready', variants: 0 };
  }

  private async fail(
    organizationId: string,
    assetId: string,
    reason: AssetFailureReason,
  ): Promise<ImageProcessOutcome> {
    await withTenant(this.handle.db, organizationId, () => this.assets.markFailed(assetId, reason));
    // The file name is the member's; the ID and the reason are enough to find the upload.
    this.logger.log({ assetId, reason }, 'asset failed');
    return { outcome: 'failed', reason };
  }
}
