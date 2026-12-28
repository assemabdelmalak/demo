import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';

import { QUEUES } from '@radd/shared';

import {
  MENU_FILES_CLEANUP_OPTIONS,
  MenuFilesCleaner,
  type MenuFilesCleanupOptions,
  type MenuFilesCleanupResult,
} from '../imports/menu-files-cleaner';
import { ReportingWorkerHost } from '../processors/reporting-worker-host';

/** The scheduler's ID in Valkey; every worker process upserts the same one. */
export const MAINTENANCE_SCHEDULER = 'db.maintenance';

/** Runs the daily cleanup on the tick of a BullMQ job scheduler, by the clock and not by uptime. */
@Processor('db.maintenance', { concurrency: QUEUES['db.maintenance'].concurrency })
export class MaintenanceProcessor extends ReportingWorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(
    private readonly menuFiles: MenuFilesCleaner,
    @InjectQueue('db.maintenance') private readonly queue: Queue,
    @Inject(MENU_FILES_CLEANUP_OPTIONS) private readonly options: MenuFilesCleanupOptions,
  ) {
    super();
  }

  /** Idempotent: upserting the same scheduler from every worker keeps one schedule. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      MAINTENANCE_SCHEDULER,
      { pattern: this.options.pattern, tz: 'UTC' },
      { name: 'db.maintenance', data: {} },
    );
    this.logger.log({ pattern: this.options.pattern }, 'daily maintenance scheduled');
  }

  /** What could not be deleted fails the job, so it is reported and tried again soon. */
  async process(job: Job): Promise<MenuFilesCleanupResult> {
    if (!QUEUES['db.maintenance'].payload.safeParse(job.data).success) {
      throw new UnrecoverableError('invalid db.maintenance payload');
    }
    const result = await this.menuFiles.run(this.options.batch);
    if (result.failed > 0) {
      throw new Error(`${String(result.failed)} menu imports or files could not be deleted`);
    }
    return result;
  }
}
