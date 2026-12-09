import { Injectable } from '@nestjs/common';

import {
  KitchenStationsRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  DomainError,
  type MemberActor,
  type MenuDraft,
  menuDraftSchema,
} from '@radd/shared';

import { MenuItemsService } from './menu-items.service';
import { toKitchenStationView, toMenuCategoryView } from './menu-views';

/**
 * The draft menu as the editor shows it (`GET /restaurants/{rid}/menu`). It grows with each
 * task: options arrive in P2-T05.
 */
@Injectable()
export class MenuService {
  constructor(
    private readonly restaurants: RestaurantsRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly stations: KitchenStationsRepository,
    private readonly items: MenuItemsRepository,
    private readonly itemViews: MenuItemsService,
  ) {}

  async draft(actor: MemberActor, restaurantId: string): Promise<MenuDraft> {
    assertCan(actor, 'menu.read');
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    // One after another: they share the request's transaction, which runs one query at a time.
    const categories = await this.categories.list(restaurantId);
    const items = await this.itemViews.views(await this.items.list(restaurantId));
    const stations = await this.stations.list(restaurantId);
    return menuDraftSchema.parse({
      restaurantId,
      defaultLocale: restaurant.defaultLocale,
      enabledLocales: restaurant.enabledLocales,
      baseCurrency: restaurant.baseCurrency,
      categories: categories.map(toMenuCategoryView),
      items,
      kitchenStations: stations.map(toKitchenStationView),
    });
  }
}
