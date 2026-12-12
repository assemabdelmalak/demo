import { Module } from '@nestjs/common';

import { MenuEventScopes } from './menu-event-scopes';
import { MenuEventsController } from './menu-events.controller';
import { MenuEventsService } from './menu-events.service';

/** Diner analytics ingest (ADR-056, P3-T07.a); the worker's `events.flush` stores the events. */
@Module({
  controllers: [MenuEventsController],
  providers: [MenuEventScopes, MenuEventsService],
})
export class AnalyticsModule {}
