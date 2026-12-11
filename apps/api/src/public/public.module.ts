import { Module } from '@nestjs/common';

import { AvailabilityModule } from '../availability/availability.module';
import { MenuPreviewStore } from '../menu/menu-preview.store';
import { PublicMenuController } from './public-menu.controller';

/**
 * Diner-facing routes under `/v1/public` (API §3). Phase 2 adds the published menu and the
 * preview; Phase 3 adds devices, tables and the rest.
 */
@Module({
  imports: [AvailabilityModule],
  controllers: [PublicMenuController],
  providers: [MenuPreviewStore],
})
export class PublicModule {}
