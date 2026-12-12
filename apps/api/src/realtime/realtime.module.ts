import { Module } from '@nestjs/common';

import { AvailabilityModule } from '../availability/availability.module';
import { DinerGateway } from './diner-gateway';

/** Socket.IO on the API (ADR-053): the diners' public room now, the rest of the gateway in P4. */
@Module({
  imports: [AvailabilityModule],
  providers: [DinerGateway],
  exports: [DinerGateway],
})
export class RealtimeModule {}
