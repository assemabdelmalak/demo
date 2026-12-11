import { type DynamicModule, Logger, Module } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuAllergensRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  MenuVersionsRepository,
  ModifierGroupsRepository,
} from '@radd/db';

import { AssetsModule } from '../assets/assets.module';
import { AvailabilityModule } from '../availability/availability.module';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { AllergenSuggester, NoAllergenSuggestions } from './allergen-suggestions';
import { DinerRevalidator, HttpDinerRevalidator } from './diner-revalidator';
import { KitchenStationsService } from './kitchen-stations.service';
import { MenuAllergensController } from './menu-allergens.controller';
import { MenuAllergensService } from './menu-allergens.service';
import { MenuCategoriesService } from './menu-categories.service';
import { MenuItemsService } from './menu-items.service';
import { MenuPreviewStore } from './menu-preview.store';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { ModifierGroupsService } from './modifier-groups.service';
import { PublishController } from './publish.controller';
import { PublishService } from './publish.service';

export interface MenuModuleOptions {
  /** Replaces the stub that suggests nothing, e.g. in tests (P6-T05: AI). */
  allergenSuggester?: AllergenSuggester | undefined;
  /** Replaces the HTTP call to the diner after a publish, e.g. to record it in tests. */
  dinerRevalidator?: DinerRevalidator | undefined;
}

/**
 * The menu editor (P2-T03 onwards): categories, kitchen stations, dishes with their ingredients,
 * groups of options, the allergen workflow, and preview and publish (P2-T08).
 */
@Module({})
export class MenuModule {
  static register(options: MenuModuleOptions = {}): DynamicModule {
    return {
      module: MenuModule,
      imports: [RestaurantsModule, AssetsModule, AvailabilityModule],
      controllers: [MenuController, MenuAllergensController, PublishController],
      // Repositories take their transaction from the tenant scope, so one instance serves all
      // requests.
      providers: [
        MenuService,
        MenuCategoriesService,
        KitchenStationsService,
        MenuItemsService,
        ModifierGroupsService,
        MenuAllergensService,
        PublishService,
        MenuPreviewStore,
        {
          provide: AllergenSuggester,
          useValue: options.allergenSuggester ?? new NoAllergenSuggestions(),
        },
        {
          provide: DinerRevalidator,
          inject: [API_ENV],
          useFactory: (env: ApiEnv): DinerRevalidator =>
            options.dinerRevalidator ??
            new HttpDinerRevalidator(
              env.DINER_PUBLIC_URL,
              env.DINER_REVALIDATE_SECRET,
              new Logger('DinerRevalidator'),
            ),
        },
        { provide: MenuVersionsRepository, useValue: new MenuVersionsRepository() },
        { provide: ModifierGroupsRepository, useValue: new ModifierGroupsRepository() },
        { provide: MenuItemsRepository, useValue: new MenuItemsRepository() },
        { provide: MenuAllergensRepository, useValue: new MenuAllergensRepository() },
        { provide: MenuCategoriesRepository, useValue: new MenuCategoriesRepository() },
        { provide: KitchenStationsRepository, useValue: new KitchenStationsRepository() },
      ],
    };
  }
}
