import { createZodDto } from 'nestjs-zod';

import {
  allergenSuggestionRunSchema,
  allergenMatrixQuerySchema,
  allergenMatrixSchema,
  bulkMenuItemsSchema,
  bulkSetAllergenSchema,
  categoryItemsParamsSchema,
  confirmDishAllergensSchema,
  confirmModifierOptionAllergensSchema,
  createMenuCategorySchema,
  createMenuItemSchema,
  createModifierGroupSchema,
  deleteMenuCategoryQuerySchema,
  dishAllergensListSchema,
  dishAllergensSchema,
  kitchenStationInputSchema,
  kitchenStationListSchema,
  kitchenStationSchema,
  menuCategoryListSchema,
  menuCategorySchema,
  menuDraftSchema,
  menuItemAvailabilitySchema,
  menuItemListSchema,
  menuItemSchema,
  modifierGroupListSchema,
  modifierGroupSchema,
  modifierOptionAvailabilitySchema,
  reorderMenuCategoriesSchema,
  reorderMenuItemsSchema,
  replaceMenuItemIngredientsSchema,
  replaceMenuItemModifierGroupsSchema,
  replaceMenuItemVariantsSchema,
  restaurantChildParamsSchema,
  setDishAllergensSchema,
  suggestAllergensSchema,
  updateMenuCategorySchema,
  updateMenuItemSchema,
  updateModifierGroupSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto/menu.ts (one schema per DTO).
export class MenuDraftDto extends createZodDto(menuDraftSchema) {}
export class MenuCategoryDto extends createZodDto(menuCategorySchema) {}
export class MenuCategoryListDto extends createZodDto(menuCategoryListSchema) {}
export class CreateMenuCategoryDto extends createZodDto(createMenuCategorySchema) {}
export class UpdateMenuCategoryDto extends createZodDto(updateMenuCategorySchema) {}
export class ReorderMenuCategoriesDto extends createZodDto(reorderMenuCategoriesSchema) {}
export class DeleteMenuCategoryQueryDto extends createZodDto(deleteMenuCategoryQuerySchema) {}
export class KitchenStationDto extends createZodDto(kitchenStationSchema) {}
export class KitchenStationListDto extends createZodDto(kitchenStationListSchema) {}
export class KitchenStationInputDto extends createZodDto(kitchenStationInputSchema) {}
export class RestaurantChildParamsDto extends createZodDto(restaurantChildParamsSchema) {}
export class CategoryItemsParamsDto extends createZodDto(categoryItemsParamsSchema) {}
export class MenuItemDto extends createZodDto(menuItemSchema) {}
export class MenuItemListDto extends createZodDto(menuItemListSchema) {}
export class CreateMenuItemDto extends createZodDto(createMenuItemSchema) {}
export class UpdateMenuItemDto extends createZodDto(updateMenuItemSchema) {}
export class ReplaceMenuItemVariantsDto extends createZodDto(replaceMenuItemVariantsSchema) {}
export class ReorderMenuItemsDto extends createZodDto(reorderMenuItemsSchema) {}
export class BulkMenuItemsDto extends createZodDto(bulkMenuItemsSchema) {}
export class MenuItemAvailabilityDto extends createZodDto(menuItemAvailabilitySchema) {}
export class ReplaceMenuItemIngredientsDto extends createZodDto(replaceMenuItemIngredientsSchema) {}
export class ReplaceMenuItemModifierGroupsDto extends createZodDto(
  replaceMenuItemModifierGroupsSchema,
) {}
export class ModifierGroupDto extends createZodDto(modifierGroupSchema) {}
export class ModifierGroupListDto extends createZodDto(modifierGroupListSchema) {}
export class CreateModifierGroupDto extends createZodDto(createModifierGroupSchema) {}
export class UpdateModifierGroupDto extends createZodDto(updateModifierGroupSchema) {}
export class ModifierOptionAvailabilityDto extends createZodDto(modifierOptionAvailabilitySchema) {}
export class ConfirmModifierOptionAllergensDto extends createZodDto(
  confirmModifierOptionAllergensSchema,
) {}

export class DishAllergensDto extends createZodDto(dishAllergensSchema) {}
export class DishAllergensListDto extends createZodDto(dishAllergensListSchema) {}
export class AllergenMatrixDto extends createZodDto(allergenMatrixSchema) {}
export class AllergenMatrixQueryDto extends createZodDto(allergenMatrixQuerySchema) {}
export class SetDishAllergensDto extends createZodDto(setDishAllergensSchema) {}
export class ConfirmDishAllergensDto extends createZodDto(confirmDishAllergensSchema) {}
export class BulkSetAllergenDto extends createZodDto(bulkSetAllergenSchema) {}
export class SuggestAllergensDto extends createZodDto(suggestAllergensSchema) {}
export class AllergenSuggestionRunDto extends createZodDto(allergenSuggestionRunSchema) {}
