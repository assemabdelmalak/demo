import { Module } from '@nestjs/common';

import { AvailabilityModule } from '../availability/availability.module';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { MenuPreviewStore } from '../menu/menu-preview.store';
import { RealtimeModule } from '../realtime/realtime.module';
import { JoinLimit } from '../sessions/join-limit';
import { ParticipantTokenGuard } from '../sessions/participant-token.guard';
import { PublicSessionsController } from '../sessions/public-sessions.controller';
import { SessionsService } from '../sessions/sessions.service';
import { dinerDeviceCookieSpec } from './diner-device-cookie';
import { NewDeviceLimit } from './new-device-limit';
import { PublicMenuController } from './public-menu.controller';
import { DINER_DEVICE_COOKIE_SPEC, PublicResolveController } from './public-resolve.controller';
import { PublicResolveService } from './public-resolve.service';

/**
 * Diner-facing routes under `/v1/public` (API §3). Phase 2 added the published menu and the
 * preview; Phase 3 adds the table and restaurant lookups and the device cookie (ADR-049); Phase 4
 * joining a table and the host's controls (ADR-059).
 */
@Module({
  imports: [AvailabilityModule, RealtimeModule],
  controllers: [PublicMenuController, PublicResolveController, PublicSessionsController],
  providers: [
    MenuPreviewStore,
    PublicResolveService,
    NewDeviceLimit,
    SessionsService,
    JoinLimit,
    ParticipantTokenGuard,
    {
      provide: DINER_DEVICE_COOKIE_SPEC,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => dinerDeviceCookieSpec(env),
    },
  ],
})
export class PublicModule {}
