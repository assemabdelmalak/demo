import { createZodDto } from 'nestjs-zod';

import {
  applyImportSchema,
  createImportSchema,
  currentImportSchema,
  editImportDraftSchema,
  importDraftViewSchema,
  importedDishesSchema,
  importPageLinkSchema,
  importPageParamsSchema,
  importParamsSchema,
  importSchema,
  translateImportDraftSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto (one schema per DTO).
export class CreateImportDto extends createZodDto(createImportSchema) {}
export class ImportParamsDto extends createZodDto(importParamsSchema) {}
export class ImportPageParamsDto extends createZodDto(importPageParamsSchema) {}
export class CurrentImportDto extends createZodDto(currentImportSchema) {}
export class ImportDto extends createZodDto(importSchema) {}
export class ImportPageLinkDto extends createZodDto(importPageLinkSchema) {}
export class ImportDraftDto extends createZodDto(importDraftViewSchema) {}
export class TranslateImportDraftDto extends createZodDto(translateImportDraftSchema) {}
export class EditImportDraftDto extends createZodDto(editImportDraftSchema) {}
export class ApplyImportDto extends createZodDto(applyImportSchema) {}
export class ImportedDishesDto extends createZodDto(importedDishesSchema) {}
