import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Module } from '@nestjs/common';

import {
  DEFAULT_MENU_FILES_CLEANUP,
  MENU_FILES_CLEANUP_OPTIONS,
  MenuFilesCleaner,
  type MenuFilesCleanupOptions,
} from '../imports/menu-files-cleaner';
import { MaintenanceProcessor } from './maintenance.processor';

/** The daily `db.maintenance` job (ARCHITECTURE §5): menu files past their date so far (ADR-076). */
@Module({})
export class MaintenanceModule {
  static register(options: Partial<MenuFilesCleanupOptions> = {}): DynamicModule {
    const resolved: MenuFilesCleanupOptions = { ...DEFAULT_MENU_FILES_CLEANUP, ...options };
    return {
      module: MaintenanceModule,
      imports: [BullModule.registerQueue({ name: 'db.maintenance' })],
      providers: [
        { provide: MENU_FILES_CLEANUP_OPTIONS, useValue: resolved },
        MenuFilesCleaner,
        MaintenanceProcessor,
      ],
      exports: [MenuFilesCleaner],
    };
  }
}
