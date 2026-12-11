import { createZodDto } from 'nestjs-zod';

import {
  createDiningTableSchema,
  diningAreaInputSchema,
  diningAreaSchema,
  diningFloorSchema,
  diningTableSchema,
  qrPdfQuerySchema,
  updateDiningTableSchema,
} from '@radd/shared';

// Nest wrappers around the shared schemas in packages/shared/src/dto/tables.ts.
export class DiningFloorDto extends createZodDto(diningFloorSchema) {}
export class DiningAreaDto extends createZodDto(diningAreaSchema) {}
export class DiningAreaInputDto extends createZodDto(diningAreaInputSchema) {}
export class DiningTableDto extends createZodDto(diningTableSchema) {}
export class CreateDiningTableDto extends createZodDto(createDiningTableSchema) {}
export class UpdateDiningTableDto extends createZodDto(updateDiningTableSchema) {}
export class QrPdfQueryDto extends createZodDto(qrPdfQuerySchema) {}
