import { createZodDto } from 'nestjs-zod';

import {
  paymentNoteBodySchema,
  setSplitModeBodySchema,
  staffSetSplitModeBodySchema,
  tableBillSchema,
} from '@radd/shared';

export class TableBillDto extends createZodDto(tableBillSchema) {}
export class SetSplitModeBodyDto extends createZodDto(setSplitModeBodySchema) {}
export class StaffSetSplitModeBodyDto extends createZodDto(staffSetSplitModeBodySchema) {}
export class PaymentNoteBodyDto extends createZodDto(paymentNoteBodySchema) {}
