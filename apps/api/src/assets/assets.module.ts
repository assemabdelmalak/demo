import { Module } from '@nestjs/common';

import { AssetsRepository } from '@radd/db';

import { AssetImagesService } from './asset-images.service';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';

/**
 * Uploads (API §4 "Assets", ADR-040): presign, complete, read. Processing is the worker's.
 * `AssetImagesService` lets other modules attach and show images.
 */
@Module({
  controllers: [AssetsController],
  // The repository takes its transaction from the tenant scope, so one instance serves all requests.
  providers: [
    AssetsService,
    AssetImagesService,
    { provide: AssetsRepository, useValue: new AssetsRepository() },
  ],
  exports: [AssetImagesService],
})
export class AssetsModule {}
