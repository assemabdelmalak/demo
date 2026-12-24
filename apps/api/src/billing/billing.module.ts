import { Module } from '@nestjs/common';

import { RealtimeModule } from '../realtime/realtime.module';
import { ParticipantTokenGuard } from '../sessions/participant-token.guard';
import { SessionsService } from '../sessions/sessions.service';
import { BillLimit } from './bill-limit';
import { BillingService } from './billing.service';
import { PaymentsService } from './payments.service';
import { PublicBillController } from './public-bill.controller';
import { PublicReceiptsController } from './public-receipts.controller';
import { ReceiptLinks } from './receipt-token';
import { ReceiptsService } from './receipts.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { StaffBillController } from './staff-bill.controller';
import { StaffPaymentsController } from './staff-payments.controller';

/**
 * The bill (P5-T02.a, ADR-070, ADR-071): asking for it and reading it, on a phone and for staff,
 * how it is split, "I'll pay for…" notes, and staff's payments and discounts (P5-T03.a, ADR-072),
 * receipts (P5-T04.a, ADR-073) and the daily report (P5-T05.a, ADR-074).
 * `SessionsService` is used for the locked session (`inSession`) and its event routing (`publish`).
 */
@Module({
  imports: [RealtimeModule],
  controllers: [
    PublicBillController,
    PublicReceiptsController,
    StaffBillController,
    StaffPaymentsController,
    ReportsController,
  ],
  providers: [
    BillingService,
    PaymentsService,
    ReceiptsService,
    ReceiptLinks,
    ReportsService,
    BillLimit,
    SessionsService,
    ParticipantTokenGuard,
  ],
})
export class BillingModule {}
