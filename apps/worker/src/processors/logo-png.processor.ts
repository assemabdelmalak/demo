import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

import { AssetsRepository, type DbHandle, withTenant } from '@radd/db';
import { logoPngKey, QUEUES } from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { LOGO_SOURCE_MAX_BYTES, logoPng } from '../images/logo-png';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { ReportingWorkerHost } from './reporting-worker-host';

export type LogoPngOutcome = { outcome: 'written'; bytes: number } | { outcome: 'skipped' };

/**
 * `image.logo_png` (P2-T10.a, ADR-043, the PNG that ADR-040 left to the tents): writes a PNG copy
 * of a processed logo, from its largest WebP variant, next to the variants in the public bucket.
 * Safe to run twice: the key is fixed and the copy is overwritten with the same picture. An asset
 * that is gone, not processed or not an image is skipped; the tents then print without a logo.
 */
@Processor('image.logo_png', { concurrency: QUEUES['image.logo_png'].concurrency })
export class LogoPngProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(LogoPngProcessor.name);
  private readonly assets = new AssetsRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {
    super();
  }

  async process(job: Job): Promise<LogoPngOutcome> {
    const parsed = QUEUES['image.logo_png'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid image.logo_png payload');
    const { assetId, organizationId } = parsed.data;

    // Read in the payload's organisation: Row Level Security hides any other organisation's asset.
    const asset = await withTenant(this.handle.db, organizationId, () =>
      this.assets.findById(assetId),
    );
    if (!asset || asset.kind !== 'image' || asset.status !== 'ready') return { outcome: 'skipped' };
    const source = asset.variants
      .filter((variant) => variant.format === 'webp')
      .sort((a, b) => b.width - a.width)[0];
    if (!source) return { outcome: 'skipped' };

    const bytes = await this.storage.get(
      this.env.S3_BUCKET_PUBLIC,
      source.key,
      LOGO_SOURCE_MAX_BYTES,
    );
    if (!bytes) return { outcome: 'skipped' };
    const png = await logoPng(bytes);
    await this.storage.put({
      bucket: this.env.S3_BUCKET_PUBLIC,
      key: logoPngKey(organizationId, assetId),
      body: png,
      contentType: 'image/png',
      // Rewritten in place if the job runs again, so it must not be cached for long.
      cacheControl: 'public, max-age=3600',
    });
    this.logger.debug({ assetId, bytes: png.byteLength }, 'logo PNG written');
    return { outcome: 'written', bytes: png.byteLength };
  }
}
