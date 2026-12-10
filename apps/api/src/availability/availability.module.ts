import { Module } from '@nestjs/common';

import { LiveAvailability } from './live-availability';

/**
 * Live availability (P2-T09, ADR-042), shared by the menu editor (the "86" switches), publishing,
 * the exchange rate and the public route that diners read.
 */
@Module({
  providers: [LiveAvailability],
  exports: [LiveAvailability],
})
export class AvailabilityModule {}
