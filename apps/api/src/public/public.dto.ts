import { createZodDto } from 'nestjs-zod';

import {
  dinerDeviceSchema,
  menuPreviewParamsSchema,
  menuPreviewSchema,
  menuSnapshotSchema,
  publicAvailabilityParamsSchema,
  publicAvailabilitySchema,
  publicMenuVersionParamsSchema,
  publicRestaurantParamsSchema,
  publicRestaurantSchema,
  publicTableParamsSchema,
  publicTableSchema,
} from '@radd/shared';

export class PublicMenuVersionParamsDto extends createZodDto(publicMenuVersionParamsSchema) {}
export class MenuSnapshotDto extends createZodDto(menuSnapshotSchema) {}
export class PublicAvailabilityParamsDto extends createZodDto(publicAvailabilityParamsSchema) {}
export class PublicAvailabilityDto extends createZodDto(publicAvailabilitySchema) {}
export class MenuPreviewParamsDto extends createZodDto(menuPreviewParamsSchema) {}
export class MenuPreviewDto extends createZodDto(menuPreviewSchema) {}
export class PublicTableParamsDto extends createZodDto(publicTableParamsSchema) {}
export class PublicTableDto extends createZodDto(publicTableSchema) {}
export class PublicRestaurantParamsDto extends createZodDto(publicRestaurantParamsSchema) {}
export class PublicRestaurantDto extends createZodDto(publicRestaurantSchema) {}
export class DinerDeviceDto extends createZodDto(dinerDeviceSchema) {}
