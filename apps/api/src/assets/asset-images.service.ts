import { Inject, Injectable } from '@nestjs/common';

import { type AssetRow, AssetsRepository } from '@radd/db';
import { DomainError, type ImageView, imageViewSchema } from '@radd/shared';

import { API_ENV, type ApiEnv } from '../config/env.module';

/** A stored variant as a CDN URL; variants are public, originals never are (ADR-040). */
export function variantViews(
  variants: AssetRow['variants'],
  cdnUrl: string,
): { format: AssetRow['variants'][number]['format']; width: number; url: string }[] {
  const base = cdnUrl.replace(/\/+$/, '');
  return variants.map((variant) => ({
    format: variant.format,
    width: variant.width,
    url: `${base}/${variant.key}`,
  }));
}

/**
 * Images attached where diners see them: a restaurant's logo and cover now, a dish's photo from
 * P2-T04. Runs in the request's tenant transaction, like the repositories it uses.
 */
@Injectable()
export class AssetImagesService {
  constructor(
    private readonly assets: AssetsRepository,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /**
   * The images that can be shown among `assetIds`, by ID. One that is missing, deleted or not
   * processed is left out, so the caller shows no image rather than a broken one.
   */
  async views(assetIds: readonly (string | null)[]): Promise<Map<string, ImageView>> {
    const ids = [...new Set(assetIds.filter((id): id is string => id !== null))];
    const rows = await this.assets.findReadyImages(ids);
    return new Map(
      rows.map((row) => [
        row.id,
        imageViewSchema.parse({
          assetId: row.id,
          width: row.width,
          height: row.height,
          thumbhash: row.thumbhash,
          variants: variantViews(row.variants, this.env.CDN_PUBLIC_URL),
        }),
      ]),
    );
  }

  /**
   * Refuses an asset that cannot be shown as an image yet: one this organisation does not have
   * (another organisation's answers the same), a file that is not an image, or one the worker has
   * not made `ready`. `field` names the body field in a validation error.
   */
  async assertAttachable(assetId: string, field: string): Promise<void> {
    const row = await this.assets.findById(assetId);
    if (!row) {
      throw new DomainError('VALIDATION_FAILED', {
        errors: [{ path: field, message: 'File not found' }],
      });
    }
    if (row.kind !== 'image') {
      throw new DomainError('VALIDATION_FAILED', {
        errors: [{ path: field, message: 'This file is not an image' }],
      });
    }
    if (row.status !== 'ready') {
      throw new DomainError('ASSET_NOT_READY', {
        detail:
          row.status === 'failed'
            ? 'This image could not be processed; upload it again'
            : 'This image is still being processed',
        extensions: { status: row.status },
      });
    }
  }
}
