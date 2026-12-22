import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';

import { QUEUES } from '@radd/shared';

import { ReportingWorkerHost } from '../processors/reporting-worker-host';
import {
  type HousekeepingResult,
  SESSIONS_HOUSEKEEPING_OPTIONS,
  SessionsHousekeeper,
  type SessionsHousekeepingOptions,
} from './sessions-housekeeper';

/** The scheduler's ID in Valkey; every worker process upserts the same one. */
export const SESSIONS_HOUSEKEEPING_SCHEDULER = 'sessions.housekeeping';

/**
 * Runs `SessionsHousekeeper` on every tick of a BullMQ job scheduler (every 5 minutes, ADR-065). A
 * failed tick is not retried: the next tick is the retry, and an idle table waits 5 more minutes.
 */
@Processor('sessions.housekeeping', {
  concurrency: QUEUES['sessions.housekeeping'].concurrency,
})
export class SessionsHousekeepingProcessor
  extends ReportingWorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(SessionsHousekeepingProcessor.name);

  constructor(
    private readonly housekeeper: SessionsHousekeeper,
    @InjectQueue('sessions.housekeeping') private readonly queue: Queue,
    @Inject(SESSIONS_HOUSEKEEPING_OPTIONS) private readonly options: SessionsHousekeepingOptions,
  ) {
    super();
  }

  /** Idempotent: upserting the same scheduler from every worker keeps one schedule. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SESSIONS_HOUSEKEEPING_SCHEDULER,
      { every: this.options.everyMs },
      {
        name: 'sessions.housekeeping',
        data: {},
        opts: {
          attempts: 1,
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 500 },
        },
      },
    );
    this.logger.log({ everyMs: this.options.everyMs }, 'sessions housekeeping scheduled');
  }

  async process(job: Job): Promise<HousekeepingResult> {
    if (!QUEUES['sessions.housekeeping'].payload.safeParse(job.data).success) {
      throw new UnrecoverableError('invalid sessions.housekeeping payload');
    }
    return this.housekeeper.run(new Date(), this.options.batch);
  }
}
