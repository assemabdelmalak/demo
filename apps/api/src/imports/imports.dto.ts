import { createZodDto } from 'nestjs-zod';

import {
  createImportSchema,
  importPageLinkSchema,
  importPageParamsSchema,
  importParamsSchema,
  importSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto (one schema per DTO).
export class CreateImportDto extends createZodDto(createImportSchema) {}
export class ImportParamsDto extends createZodDto(importParamsSchema) {}
export class ImportPageParamsDto extends createZodDto(importPageParamsSchema) {}
export class ImportDto extends createZodDto(importSchema) {}
export class ImportPageLinkDto extends createZodDto(importPageLinkSchema) {}
