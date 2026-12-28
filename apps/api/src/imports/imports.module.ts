import { Module } from '@nestjs/common';

import { ImportsRepository } from '@radd/db';

import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

/** Importing a paper menu (API §4 "Imports", ADR-076). Reading the pages is the worker's. */
@Module({
  controllers: [ImportsController],
  // The repository takes its transaction from the tenant scope, so one instance serves all requests.
  providers: [ImportsService, { provide: ImportsRepository, useValue: new ImportsRepository() }],
})
export class ImportsModule {}
