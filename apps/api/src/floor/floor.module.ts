import { Module } from '@nestjs/common';

import { RealtimeModule } from '../realtime/realtime.module';
import { SessionsService } from '../sessions/sessions.service';
import { FloorController } from './floor.controller';
import { FloorService } from './floor.service';

/**
 * The staff's live floor and their decisions on rounds (P4-T09.a, ADR-064). `SessionsService`
 * is stateless here: only its event routing (`publish`) is used.
 */
@Module({
  imports: [RealtimeModule],
  controllers: [FloorController],
  providers: [FloorService, SessionsService],
})
export class FloorModule {}
