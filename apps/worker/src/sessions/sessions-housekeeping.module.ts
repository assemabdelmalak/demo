import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Module } from '@nestjs/common';

import {
  DEFAULT_SESSIONS_HOUSEKEEPING,
  SESSIONS_HOUSEKEEPING_OPTIONS,
  SessionsHousekeeper,
  type SessionsHousekeepingOptions,
} from './sessions-housekeeper';
import { SessionsHousekeepingProcessor } from './sessions-housekeeping.processor';

/** The table sessions' housekeeping (P4-T12, ADR-065): its scheduler, processor and service. */
@Module({})
export class SessionsHousekeepingModule {
  static register(options: Partial<SessionsHousekeepingOptions> = {}): DynamicModule {
    const resolved: SessionsHousekeepingOptions = { ...DEFAULT_SESSIONS_HOUSEKEEPING, ...options };
    return {
      module: SessionsHousekeepingModule,
      imports: [BullModule.registerQueue({ name: 'sessions.housekeeping' })],
      providers: [
        { provide: SESSIONS_HOUSEKEEPING_OPTIONS, useValue: resolved },
        SessionsHousekeeper,
        SessionsHousekeepingProcessor,
      ],
      exports: [SessionsHousekeeper],
    };
  }
}
