import { Module } from '@nestjs/common';

import { ReceiptLinks } from '../billing/receipt-token';
import { RealtimeModule } from '../realtime/realtime.module';
import { SessionItemsService } from '../sessions/session-items.service';
import { SessionsService } from '../sessions/sessions.service';
import { FloorController } from './floor.controller';
import { FloorService } from './floor.service';
import { TableDetailController } from './table-detail.controller';
import { TableDetailService } from './table-detail.service';
import { StaffWaiterCallsService } from './waiter-calls.service';

/**
 * The staff's live floor, their decisions on rounds (P4-T09.a), a table's detail (P4-T09.b,
 * ADR-064) and answering waiter calls (P4-T11, ADR-065). `SessionsService` and `SessionItemsService` are used for their event routing
 * (`publish`) and the order-line check.
 */
@Module({
  imports: [RealtimeModule],
  controllers: [FloorController, TableDetailController],
  providers: [
    FloorService,
    TableDetailService,
    StaffWaiterCallsService,
    SessionsService,
    SessionItemsService,
    ReceiptLinks,
  ],
})
export class FloorModule {}
