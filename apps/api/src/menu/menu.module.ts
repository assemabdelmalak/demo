import { type DynamicModule, Module } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuAllergensRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  ModifierGroupsRepository,
} from '@radd/db';

import { AssetsModule } from '../assets/assets.module';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { AllergenSuggester, NoAllergenSuggestions } from './allergen-suggestions';
import { KitchenStationsService } from './kitchen-stations.service';
import { MenuAllergensController } from './menu-allergens.controller';
import { MenuAllergensService } from './menu-allergens.service';
import { MenuCategoriesService } from './menu-categories.service';
import { MenuItemsService } from './menu-items.service';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { ModifierGroupsService } from './modifier-groups.service';

/**
 * The menu editor (P2-T03 onwards): categories, kitchen stations, dishes with their ingredients,
 * groups of options, and the allergen workflow so far.
 */
@Module({})
export class MenuModule {
  /** `allergenSuggester` replaces the stub that suggests nothing, e.g. in tests (P6-T05: AI). */
  static register(allergenSuggester?: AllergenSuggester): DynamicModule {
    return {
      module: MenuModule,
      imports: [RestaurantsModule, AssetsModule],
      controllers: [MenuController, MenuAllergensController],
      // Repositories take their transaction from the tenant scope, so one instance serves all
      // requests.
      providers: [
        MenuService,
        MenuCategoriesService,
        KitchenStationsService,
        MenuItemsService,
        ModifierGroupsService,
        MenuAllergensService,
        {
          provide: AllergenSuggester,
          useValue: allergenSuggester ?? new NoAllergenSuggestions(),
        },
        { provide: ModifierGroupsRepository, useValue: new ModifierGroupsRepository() },
        { provide: MenuItemsRepository, useValue: new MenuItemsRepository() },
        { provide: MenuAllergensRepository, useValue: new MenuAllergensRepository() },
        { provide: MenuCategoriesRepository, useValue: new MenuCategoriesRepository() },
        { provide: KitchenStationsRepository, useValue: new KitchenStationsRepository() },
      ],
    };
  }
}
