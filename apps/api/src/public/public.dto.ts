import { createZodDto } from 'nestjs-zod';

import {
  menuPreviewParamsSchema,
  menuPreviewSchema,
  menuSnapshotSchema,
  publicAvailabilityParamsSchema,
  publicAvailabilitySchema,
  publicMenuVersionParamsSchema,
} from '@radd/shared';

export class PublicMenuVersionParamsDto extends createZodDto(publicMenuVersionParamsSchema) {}
export class MenuSnapshotDto extends createZodDto(menuSnapshotSchema) {}
export class PublicAvailabilityParamsDto extends createZodDto(publicAvailabilityParamsSchema) {}
export class PublicAvailabilityDto extends createZodDto(publicAvailabilitySchema) {}
export class MenuPreviewParamsDto extends createZodDto(menuPreviewParamsSchema) {}
export class MenuPreviewDto extends createZodDto(menuPreviewSchema) {}
