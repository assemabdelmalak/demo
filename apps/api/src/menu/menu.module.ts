import { Module } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuAllergensRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  ModifierGroupsRepository,
} from '@radd/db';

import { AssetsModule } from '../assets/assets.module';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { KitchenStationsService } from './kitchen-stations.service';
import { MenuCategoriesService } from './menu-categories.service';
import { MenuItemsService } from './menu-items.service';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { ModifierGroupsService } from './modifier-groups.service';

/**
 * The menu editor (P2-T03 onwards): categories, kitchen stations, dishes with their ingredients,
 * and groups of options so far.
 */
@Module({
  imports: [RestaurantsModule, AssetsModule],
  controllers: [MenuController],
  // Repositories take their transaction from the tenant scope, so one instance serves all requests.
  providers: [
    MenuService,
    MenuCategoriesService,
    KitchenStationsService,
    MenuItemsService,
    ModifierGroupsService,
    { provide: ModifierGroupsRepository, useValue: new ModifierGroupsRepository() },
    { provide: MenuItemsRepository, useValue: new MenuItemsRepository() },
    { provide: MenuAllergensRepository, useValue: new MenuAllergensRepository() },
    { provide: MenuCategoriesRepository, useValue: new MenuCategoriesRepository() },
    { provide: KitchenStationsRepository, useValue: new KitchenStationsRepository() },
  ],
})
export class MenuModule {}
