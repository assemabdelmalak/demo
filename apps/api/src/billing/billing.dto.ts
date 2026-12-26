import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import {
  applyDiscountBodySchema,
  billEntryParamsSchema,
  dailyReportQuerySchema,
  dailyReportSchema,
  myReceiptSchema,
  paymentNoteBodySchema,
  receiptPdfQuerySchema,
  receiptSchema,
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

// Receipts (P5-T04.a, ADR-073)
export class ReceiptDto extends createZodDto(receiptSchema) {}
export class MyReceiptDto extends createZodDto(myReceiptSchema) {}
export class ReceiptPdfQueryDto extends createZodDto(receiptPdfQuerySchema) {}
/** Any text: a token that is not one of ours is a receipt not found, never a bad request. */
export class ReceiptParamsDto extends createZodDto(z.object({ token: z.string() })) {}

// The daily report (P5-T05.a, ADR-074)
export class DailyReportDto extends createZodDto(dailyReportSchema) {}
export class DailyReportQueryDto extends createZodDto(dailyReportQuerySchema) {}
