import { Module } from '@nestjs/common';

import { KitchenStationsRepository, MenuCategoriesRepository } from '@radd/db';

import { RestaurantsModule } from '../restaurants/restaurants.module';
import { KitchenStationsService } from './kitchen-stations.service';
import { MenuCategoriesService } from './menu-categories.service';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';

/** The menu editor (P2-T03 onwards): categories and kitchen stations so far. */
@Module({
  imports: [RestaurantsModule],
  controllers: [MenuController],
  // Repositories take their transaction from the tenant scope, so one instance serves all requests.
  providers: [
    MenuService,
    MenuCategoriesService,
    KitchenStationsService,
    { provide: MenuCategoriesRepository, useValue: new MenuCategoriesRepository() },
    { provide: KitchenStationsRepository, useValue: new KitchenStationsRepository() },
  ],
})
export class MenuModule {}
