import { Module } from '@nestjs/common';

import {
  ImportedDishesRepository,
  ImportsRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  RestaurantsRepository,
} from '@radd/db';

import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

/** Importing a paper menu (API §4 "Imports", ADR-076). Reading the pages is the worker's. */
@Module({
  controllers: [ImportsController],
  // Repositories take their transaction from the tenant scope, so one instance serves all requests.
  providers: [
    ImportsService,
    { provide: ImportsRepository, useValue: new ImportsRepository() },
    { provide: ImportedDishesRepository, useValue: new ImportedDishesRepository() },
    { provide: MenuCategoriesRepository, useValue: new MenuCategoriesRepository() },
    { provide: MenuItemsRepository, useValue: new MenuItemsRepository() },
    { provide: RestaurantsRepository, useValue: new RestaurantsRepository() },
  ],
})
export class ImportsModule {}
