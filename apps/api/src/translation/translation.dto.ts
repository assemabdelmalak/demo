import { createZodDto } from 'nestjs-zod';

import {
  acceptedTranslationSchema,
  acceptTranslationSchema,
  glossaryInputSchema,
  glossarySchema,
  translateMenuSchema,
  translationRunSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto (one schema per DTO).
export class GlossaryDto extends createZodDto(glossarySchema) {}
export class GlossaryInputDto extends createZodDto(glossaryInputSchema) {}
export class TranslateMenuDto extends createZodDto(translateMenuSchema) {}
export class TranslationRunDto extends createZodDto(translationRunSchema) {}
export class AcceptTranslationDto extends createZodDto(acceptTranslationSchema) {}
export class AcceptedTranslationDto extends createZodDto(acceptedTranslationSchema) {}
