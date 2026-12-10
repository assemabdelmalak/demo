import { createZodDto } from 'nestjs-zod';

import {
  menuPreviewParamsSchema,
  menuPreviewSchema,
  menuSnapshotSchema,
  publicMenuVersionParamsSchema,
} from '@radd/shared';

export class PublicMenuVersionParamsDto extends createZodDto(publicMenuVersionParamsSchema) {}
export class MenuSnapshotDto extends createZodDto(menuSnapshotSchema) {}
export class MenuPreviewParamsDto extends createZodDto(menuPreviewParamsSchema) {}
export class MenuPreviewDto extends createZodDto(menuPreviewSchema) {}
