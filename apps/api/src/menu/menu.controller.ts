import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';

import {
  type KitchenStationList,
  type KitchenStationView,
  type MemberActor,
  type MenuCategoryList,
  type MenuCategoryView,
  type MenuDraft,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import { KitchenStationsService } from './kitchen-stations.service';
import { MenuCategoriesService } from './menu-categories.service';
import {
  CreateMenuCategoryDto,
  DeleteMenuCategoryQueryDto,
  KitchenStationDto,
  KitchenStationInputDto,
  KitchenStationListDto,
  MenuCategoryDto,
  MenuCategoryListDto,
  MenuDraftDto,
  ReorderMenuCategoriesDto,
  RestaurantChildParamsDto,
  UpdateMenuCategoryDto,
} from './menu.dto';
import { MenuService } from './menu.service';

/**
 * The menu editor (API §4 "Menu", P2-T03). Reads need `menu.read` (every member); writes need
 * `menu.edit` (owner and manager) and an `Idempotency-Key`. Diners see changes at the next
 * publish (P2-T08).
 */
@ApiTags('menu')
@Controller('restaurants/:rid')
export class MenuController {
  constructor(
    private readonly menu: MenuService,
    private readonly categories: MenuCategoriesService,
    private readonly stations: KitchenStationsService,
  ) {}

  /** The draft menu in menu order: categories and kitchen stations (dishes from P2-T04). */
  @Get('menu')
  @RequirePermission('menu.read')
  @ApiOkResponse({ type: MenuDraftDto })
  draft(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<MenuDraft> {
    return this.menu.draft(actor, params.rid);
  }

  /** A new category at the end of the menu, visible and always offered unless told otherwise. */
  @Post('categories')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: MenuCategoryDto })
  createCategory(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: CreateMenuCategoryDto,
  ): Promise<MenuCategoryView> {
    return this.categories.create(actor, params.rid, body);
  }

  /** Every live category, each once, in the new order. `409 ORDER_OUT_OF_DATE` if the list changed. */
  @Put('categories/order')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuCategoryListDto })
  reorderCategories(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: ReorderMenuCategoriesDto,
  ): Promise<MenuCategoryList> {
    return this.categories.reorder(actor, params.rid, body);
  }

  @Patch('categories/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuCategoryDto })
  updateCategory(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: UpdateMenuCategoryDto,
  ): Promise<MenuCategoryView> {
    return this.categories.update(actor, params.rid, params.id, body);
  }

  /**
   * Deletes a category (soft). One with dishes needs `?moveItemsTo=` another category;
   * otherwise `409 CATEGORY_NOT_EMPTY` with `itemCount`.
   */
  @Delete('categories/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async deleteCategory(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Query() query: DeleteMenuCategoryQueryDto,
  ): Promise<void> {
    await this.categories.delete(actor, params.rid, params.id, query);
  }

  @Get('kitchen-stations')
  @RequirePermission('menu.read')
  @ApiOkResponse({ type: KitchenStationListDto })
  listStations(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<KitchenStationList> {
    return this.stations.list(actor, params.rid);
  }

  @Post('kitchen-stations')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: KitchenStationDto })
  createStation(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: KitchenStationInputDto,
  ): Promise<KitchenStationView> {
    return this.stations.create(actor, params.rid, body);
  }

  @Patch('kitchen-stations/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: KitchenStationDto })
  renameStation(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: KitchenStationInputDto,
  ): Promise<KitchenStationView> {
    return this.stations.rename(actor, params.rid, params.id, body);
  }

  /** Takes the station off every category and dish that uses it, then deletes it. */
  @Delete('kitchen-stations/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async deleteStation(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<void> {
    await this.stations.delete(actor, params.rid, params.id);
  }
}
