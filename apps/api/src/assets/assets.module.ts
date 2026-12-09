import { Module } from '@nestjs/common';

import { AssetsRepository } from '@radd/db';

import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';

/** Uploads (API §4 "Assets", ADR-040): presign, complete, read. Processing is the worker's. */
@Module({
  controllers: [AssetsController],
  // The repository takes its transaction from the tenant scope, so one instance serves all requests.
  providers: [AssetsService, { provide: AssetsRepository, useValue: new AssetsRepository() }],
})
export class AssetsModule {}
