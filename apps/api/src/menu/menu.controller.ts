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
  type MenuItemList,
  type MenuItemView,
  type ModifierGroupList,
  type ModifierGroupView,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import { KitchenStationsService } from './kitchen-stations.service';
import { MenuCategoriesService } from './menu-categories.service';
import { MenuItemsService } from './menu-items.service';
import {
  BulkMenuItemsDto,
  CategoryItemsParamsDto,
  ConfirmModifierOptionAllergensDto,
  CreateMenuCategoryDto,
  CreateMenuItemDto,
  CreateModifierGroupDto,
  DeleteMenuCategoryQueryDto,
  KitchenStationDto,
  KitchenStationInputDto,
  KitchenStationListDto,
  MenuCategoryDto,
  MenuCategoryListDto,
  MenuDraftDto,
  MenuItemAvailabilityDto,
  MenuItemDto,
  MenuItemListDto,
  ModifierGroupDto,
  ModifierOptionAvailabilityDto,
  ModifierGroupListDto,
  ReorderMenuCategoriesDto,
  ReorderMenuItemsDto,
  ReplaceMenuItemIngredientsDto,
  ReplaceMenuItemModifierGroupsDto,
  ReplaceMenuItemVariantsDto,
  RestaurantChildParamsDto,
  UpdateMenuCategoryDto,
  UpdateMenuItemDto,
  UpdateModifierGroupDto,
} from './menu.dto';
import { MenuService } from './menu.service';
import { ModifierGroupsService } from './modifier-groups.service';

/**
 * The menu editor (API §4 "Menu", P2-T03 to P2-T06). Reads need `menu.read`; writes need
 * `menu.edit` (owner and manager) and an `Idempotency-Key`, except the 86 switch, which staff
 * may use too (`menu.availability`), and confirming an option's allergens (`allergens.confirm`).
 * Diners see changes at the next publish (P2-T08).
 */
@ApiTags('menu')
@Controller('restaurants/:rid')
export class MenuController {
  constructor(
    private readonly menu: MenuService,
    private readonly categories: MenuCategoriesService,
    private readonly stations: KitchenStationsService,
    private readonly items: MenuItemsService,
    private readonly groups: ModifierGroupsService,
  ) {}

  /** The draft menu in menu order: categories, dishes and kitchen stations. */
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

  /**
   * A new dish at the end of its category, with its sizes if any. Its 14 allergens start
   * `unknown` and unconfirmed.
   */
  @Post('items')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: MenuItemDto })
  createItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: CreateMenuItemDto,
  ): Promise<MenuItemView> {
    return this.items.create(actor, params.rid, body);
  }

  /** One action on several dishes: hide, show, 86, un86, or move to `categoryId`. */
  @Post('items/bulk')
  @RequirePermission('menu.edit')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemListDto })
  bulkItems(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: BulkMenuItemsDto,
  ): Promise<MenuItemList> {
    return this.items.bulk(actor, params.rid, body);
  }

  @Get('items/:id')
  @RequirePermission('menu.read')
  @ApiOkResponse({ type: MenuItemDto })
  getItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<MenuItemView> {
    return this.items.get(actor, params.rid, params.id);
  }

  /**
   * Any of the dish's fields, and its sizes (`variants`) in the same save. A new description asks
   * for its allergens to be confirmed again; a new category puts it at that category's end.
   */
  @Patch('items/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemDto })
  updateItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: UpdateMenuItemDto,
  ): Promise<MenuItemView> {
    return this.items.update(actor, params.rid, params.id, body);
  }

  @Delete('items/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async deleteItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<void> {
    await this.items.delete(actor, params.rid, params.id);
  }

  /** The dish's whole list of sizes; an empty list means one price. */
  @Put('items/:id/variants')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemDto })
  replaceVariants(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: ReplaceMenuItemVariantsDto,
  ): Promise<MenuItemView> {
    return this.items.replaceVariants(actor, params.rid, params.id, body);
  }

  /** The "86" switch: sold out for now, or back on. */
  @Patch('items/:id/availability')
  @RequirePermission('menu.availability')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemDto })
  setAvailability(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: MenuItemAvailabilityDto,
  ): Promise<MenuItemView> {
    return this.items.setAvailability(actor, params.rid, params.id, body);
  }

  /**
   * Every live dish of the category, each once, in the new order. `409 ORDER_OUT_OF_DATE` if
   * the list changed.
   */
  @Put('categories/:id/items/order')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemListDto })
  reorderItems(
    @CurrentActor() actor: MemberActor,
    @Param() params: CategoryItemsParamsDto,
    @Body() body: ReorderMenuItemsDto,
  ): Promise<MenuItemList> {
    return this.items.reorder(actor, params.rid, params.id, body);
  }

  /**
   * The dish's whole list of ingredients, in order: one with its `id` is kept, one without is
   * new, one left out is removed. Clears the allergen confirmation when the list changes.
   */
  @Put('items/:id/ingredients')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemDto })
  replaceIngredients(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: ReplaceMenuItemIngredientsDto,
  ): Promise<MenuItemView> {
    return this.items.replaceIngredients(actor, params.rid, params.id, body);
  }

  /**
   * Exactly these groups of options on the dish, in the order diners see them. Clears the
   * allergen confirmation when the set of groups changes.
   */
  @Put('items/:id/modifier-groups')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MenuItemDto })
  replaceModifierGroups(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: ReplaceMenuItemModifierGroupsDto,
  ): Promise<MenuItemView> {
    return this.items.replaceModifierGroups(actor, params.rid, params.id, body);
  }

  @Get('modifier-groups')
  @RequirePermission('menu.read')
  @ApiOkResponse({ type: ModifierGroupListDto })
  listGroups(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<ModifierGroupList> {
    return this.groups.list(actor, params.rid);
  }

  /** A new group of options, with at least one option, at the end of the restaurant's list. */
  @Post('modifier-groups')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: ModifierGroupDto })
  createGroup(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: CreateModifierGroupDto,
  ): Promise<ModifierGroupView> {
    return this.groups.create(actor, params.rid, body);
  }

  /**
   * Any of the group's fields, and its whole list of options (`options`) in the same save. An
   * option whose allergens change loses its confirmation, and the dishes the group is on lose
   * theirs.
   */
  @Patch('modifier-groups/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ModifierGroupDto })
  updateGroup(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: UpdateModifierGroupDto,
  ): Promise<ModifierGroupView> {
    return this.groups.update(actor, params.rid, params.id, body);
  }

  /** Soft delete; the group leaves every dish it was on, whose allergens need confirming again. */
  @Delete('modifier-groups/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async deleteGroup(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<void> {
    await this.groups.delete(actor, params.rid, params.id);
  }

  /**
   * Confirms what the option adds to a dish's allergens, as the owner saw it (`addsAllergens`,
   * possibly empty). `409 ALLERGENS_OUT_OF_DATE` when the option's list is no longer that.
   */
  @Post('modifier-options/:id/confirm-allergens')
  @RequirePermission('allergens.confirm')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ModifierGroupDto })
  confirmOptionAllergens(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: ConfirmModifierOptionAllergensDto,
  ): Promise<ModifierGroupView> {
    return this.groups.confirmOptionAllergens(actor, params.rid, params.id, body);
  }

  /**
   * The "86" switch for one option: sold out for now, or back on. Diners see it at once, with no
   * new menu version (ADR-042).
   */
  @Patch('modifier-options/:id/availability')
  @RequirePermission('menu.availability')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ModifierGroupDto })
  setOptionAvailability(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: ModifierOptionAvailabilityDto,
  ): Promise<ModifierGroupView> {
    return this.groups.setOptionAvailability(actor, params.rid, params.id, body);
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
