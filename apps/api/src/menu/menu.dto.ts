import { createZodDto } from 'nestjs-zod';

import {
  createMenuCategorySchema,
  deleteMenuCategoryQuerySchema,
  kitchenStationInputSchema,
  kitchenStationListSchema,
  kitchenStationSchema,
  menuCategoryListSchema,
  menuCategorySchema,
  menuDraftSchema,
  reorderMenuCategoriesSchema,
  restaurantChildParamsSchema,
  updateMenuCategorySchema,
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
