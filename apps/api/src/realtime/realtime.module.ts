import { Module } from '@nestjs/common';

import { AvailabilityModule } from '../availability/availability.module';
import { SessionPresence } from './presence';
import { RealtimeGateway } from './realtime-gateway';

/**
 * Socket.IO on the API (ADR-053, ADR-060): the diners' public and session rooms, and the staff
 * and kitchen rooms; presence for the table bar.
 */
@Module({
  imports: [AvailabilityModule],
  providers: [RealtimeGateway, SessionPresence],
  exports: [RealtimeGateway, SessionPresence],
})
export class RealtimeModule {}
