import { createZodDto } from 'nestjs-zod';

import {
  createRestaurantSchema,
  exchangeRateListSchema,
  exchangeRateSchema,
  listExchangeRatesQuerySchema,
  listRestaurantsQuerySchema,
  restaurantDetailSchema,
  restaurantListSchema,
  restaurantParamsSchema,
  restaurantSchema,
  setExchangeRateSchema,
  slugAvailabilityQuerySchema,
  slugAvailabilitySchema,
  updateRestaurantSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto (one schema per DTO).
export class CreateRestaurantDto extends createZodDto(createRestaurantSchema) {}
export class UpdateRestaurantDto extends createZodDto(updateRestaurantSchema) {}
export class RestaurantDto extends createZodDto(restaurantSchema) {}
export class RestaurantDetailDto extends createZodDto(restaurantDetailSchema) {}
export class ListRestaurantsQueryDto extends createZodDto(listRestaurantsQuerySchema) {}
export class RestaurantListDto extends createZodDto(restaurantListSchema) {}
export class RestaurantParamsDto extends createZodDto(restaurantParamsSchema) {}
export class SetExchangeRateDto extends createZodDto(setExchangeRateSchema) {}
export class ExchangeRateDto extends createZodDto(exchangeRateSchema) {}
export class ListExchangeRatesQueryDto extends createZodDto(listExchangeRatesQuerySchema) {}
export class ExchangeRateListDto extends createZodDto(exchangeRateListSchema) {}
export class SlugAvailabilityQueryDto extends createZodDto(slugAvailabilityQuerySchema) {}
export class SlugAvailabilityDto extends createZodDto(slugAvailabilitySchema) {}
