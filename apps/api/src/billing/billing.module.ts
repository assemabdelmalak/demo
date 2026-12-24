import { Module } from '@nestjs/common';

import { RealtimeModule } from '../realtime/realtime.module';
import { ParticipantTokenGuard } from '../sessions/participant-token.guard';
import { SessionsService } from '../sessions/sessions.service';
import { BillLimit } from './bill-limit';
import { BillingService } from './billing.service';
import { PublicBillController } from './public-bill.controller';
import { StaffBillController } from './staff-bill.controller';

/**
 * The bill (P5-T02.a, ADR-070, ADR-071): asking for it and reading it, on a phone and for staff,
 * how it is split, and "I'll pay for…" notes. `SessionsService` is used for the locked session
 * (`inSession`) and its event routing (`publish`).
 */
@Module({
  imports: [RealtimeModule],
  controllers: [PublicBillController, StaffBillController],
  providers: [BillingService, BillLimit, SessionsService, ParticipantTokenGuard],
})
export class BillingModule {}
