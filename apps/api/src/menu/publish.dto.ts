import { createZodDto } from 'nestjs-zod';

import {
  listMenuVersionsQuerySchema,
  menuDraftSummarySchema,
  menuPreviewCreatedSchema,
  menuVersionListSchema,
  publishMenuResultSchema,
} from '@radd/shared';

export class PublishMenuResultDto extends createZodDto(publishMenuResultSchema) {}
export class MenuDraftSummaryDto extends createZodDto(menuDraftSummarySchema) {}
export class ListMenuVersionsQueryDto extends createZodDto(listMenuVersionsQuerySchema) {}
export class MenuVersionListDto extends createZodDto(menuVersionListSchema) {}
export class MenuPreviewCreatedDto extends createZodDto(menuPreviewCreatedSchema) {}
