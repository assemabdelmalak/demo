import { Module } from '@nestjs/common';

import {
  GlossaryRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  MenuTranslationsRepository,
  ModifierGroupsRepository,
  RestaurantsRepository,
} from '@radd/db';

import { TranslationController } from './translation.controller';
import { TranslationService } from './translation.service';

/** Translating a menu with AI, and the restaurant's glossary (ADR-079). The worker does the work. */
@Module({
  controllers: [TranslationController],
  // Repositories take their transaction from the tenant scope, so one instance serves all requests.
  providers: [
    TranslationService,
    { provide: GlossaryRepository, useValue: new GlossaryRepository() },
    { provide: MenuCategoriesRepository, useValue: new MenuCategoriesRepository() },
    { provide: MenuItemsRepository, useValue: new MenuItemsRepository() },
    { provide: MenuTranslationsRepository, useValue: new MenuTranslationsRepository() },
    { provide: ModifierGroupsRepository, useValue: new ModifierGroupsRepository() },
    { provide: RestaurantsRepository, useValue: new RestaurantsRepository() },
  ],
})
export class TranslationModule {}
