import { createZodDto } from 'nestjs-zod';

import {
  applyDiscountBodySchema,
  billEntryParamsSchema,
  paymentNoteBodySchema,
  recordPaymentBodySchema,
  setSplitModeBodySchema,
  staffSetSplitModeBodySchema,
  tableBillSchema,
  voidPaymentBodySchema,
} from '@radd/shared';

export class TableBillDto extends createZodDto(tableBillSchema) {}
export class SetSplitModeBodyDto extends createZodDto(setSplitModeBodySchema) {}
export class StaffSetSplitModeBodyDto extends createZodDto(staffSetSplitModeBodySchema) {}
export class PaymentNoteBodyDto extends createZodDto(paymentNoteBodySchema) {}

// Payments and discounts (P5-T03.a, ADR-072)
export class BillEntryParamsDto extends createZodDto(billEntryParamsSchema) {}
export class RecordPaymentBodyDto extends createZodDto(recordPaymentBodySchema) {}
export class VoidPaymentBodyDto extends createZodDto(voidPaymentBodySchema) {}
export class ApplyDiscountBodyDto extends createZodDto(applyDiscountBodySchema) {}
