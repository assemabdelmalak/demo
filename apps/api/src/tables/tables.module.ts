import { Module } from '@nestjs/common';

import { DiningRepository } from '@radd/db';

import { RestaurantsModule } from '../restaurants/restaurants.module';
import { TablesController } from './tables.controller';
import { TablesService } from './tables.service';

/** Tables, areas and QR codes (P2-T10, ADR-043). */
@Module({
  imports: [RestaurantsModule],
  controllers: [TablesController],
  // The repository takes its transaction from the tenant scope, so one instance serves all
  // requests.
  providers: [TablesService, { provide: DiningRepository, useValue: new DiningRepository() }],
})
export class TablesModule {}
