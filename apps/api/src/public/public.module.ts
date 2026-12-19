import { Module } from '@nestjs/common';

import { AvailabilityModule } from '../availability/availability.module';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { MenuPreviewStore } from '../menu/menu-preview.store';
import { RealtimeModule } from '../realtime/realtime.module';
import { WaiterCallLimit } from '../sessions/call-limit';
import { ItemMutationLimit } from '../sessions/item-limit';
import { JoinLimit } from '../sessions/join-limit';
import { ParticipantTokenGuard } from '../sessions/participant-token.guard';
import { PublicSessionItemsController } from '../sessions/public-session-items.controller';
import { PublicSessionRoundsController } from '../sessions/public-session-rounds.controller';
import { PublicSessionsController } from '../sessions/public-sessions.controller';
import { PublicWaiterCallsController } from '../sessions/public-waiter-calls.controller';
import { RoundSendLimit } from '../sessions/round-limit';
import { RoundsService } from '../sessions/rounds.service';
import { SessionItemsService } from '../sessions/session-items.service';
import { SessionsService } from '../sessions/sessions.service';
import { WaiterCallsService } from '../sessions/waiter-calls.service';
import { dinerDeviceCookieSpec } from './diner-device-cookie';
import { NewDeviceLimit } from './new-device-limit';
import { PublicMenuController } from './public-menu.controller';
import { DINER_DEVICE_COOKIE_SPEC, PublicResolveController } from './public-resolve.controller';
import { PublicResolveService } from './public-resolve.service';

/**
 * Diner-facing routes under `/v1/public` (API §3). Phase 2 added the published menu and the
 * preview; Phase 3 adds the table and restaurant lookups and the device cookie (ADR-049); Phase 4
 * joining a table and the host's controls (ADR-059), then each person's draft lines (ADR-062),
 * sending them in rounds (ADR-063) and calling staff (ADR-065).
 */
@Module({
  imports: [AvailabilityModule, RealtimeModule],
  controllers: [
    PublicMenuController,
    PublicResolveController,
    PublicSessionsController,
    PublicSessionItemsController,
    PublicSessionRoundsController,
    PublicWaiterCallsController,
  ],
  providers: [
    MenuPreviewStore,
    PublicResolveService,
    NewDeviceLimit,
    SessionsService,
    SessionItemsService,
    JoinLimit,
    ItemMutationLimit,
    RoundsService,
    RoundSendLimit,
    WaiterCallsService,
    WaiterCallLimit,
    ParticipantTokenGuard,
    {
      provide: DINER_DEVICE_COOKIE_SPEC,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => dinerDeviceCookieSpec(env),
    },
  ],
})
export class PublicModule {}
