import { Module } from '@nestjs/common';

import { RealtimeModule } from '../realtime/realtime.module';
import { SessionsService } from '../sessions/sessions.service';
import { KitchenController } from './kitchen.controller';
import { KitchenService } from './kitchen.service';

/**
 * The kitchen display (P4-T10, ADR-064): the board, a dish's move through the kitchen, "Bump
 * order", and the floor marking a ready dish served. `SessionsService` is used for its event
 * routing (`publish`).
 */
@Module({
  imports: [RealtimeModule],
  controllers: [KitchenController],
  providers: [KitchenService, SessionsService],
})
export class KitchenModule {}
