import { Module } from '@nestjs/common';

import { RealtimeModule } from '../realtime/realtime.module';
import { SessionItemsService } from '../sessions/session-items.service';
import { SessionsService } from '../sessions/sessions.service';
import { FloorController } from './floor.controller';
import { FloorService } from './floor.service';
import { TableDetailController } from './table-detail.controller';
import { TableDetailService } from './table-detail.service';

/**
 * The staff's live floor, their decisions on rounds (P4-T09.a) and a table's detail (P4-T09.b,
 * ADR-064). `SessionsService` and `SessionItemsService` are used for their event routing
 * (`publish`) and the order-line check.
 */
@Module({
  imports: [RealtimeModule],
  controllers: [FloorController, TableDetailController],
  providers: [FloorService, TableDetailService, SessionsService, SessionItemsService],
})
export class FloorModule {}
