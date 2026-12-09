import { Injectable } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuCategoriesRepository,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  DomainError,
  type MemberActor,
  type MenuDraft,
  menuDraftSchema,
} from '@radd/shared';

import { toKitchenStationView, toMenuCategoryView } from './menu-views';

/**
 * The draft menu as the editor shows it (`GET /restaurants/{rid}/menu`). It grows with each
 * task: dishes arrive in P2-T04, options in P2-T05.
 */
@Injectable()
export class MenuService {
  constructor(
    private readonly restaurants: RestaurantsRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly stations: KitchenStationsRepository,
  ) {}

  async draft(actor: MemberActor, restaurantId: string): Promise<MenuDraft> {
    assertCan(actor, 'menu.read');
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    const [categories, stations] = [
      await this.categories.list(restaurantId),
      await this.stations.list(restaurantId),
    ];
    return menuDraftSchema.parse({
      restaurantId,
      defaultLocale: restaurant.defaultLocale,
      enabledLocales: restaurant.enabledLocales,
      categories: categories.map(toMenuCategoryView),
      kitchenStations: stations.map(toKitchenStationView),
    });
  }
}
