import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';

import { QUEUES } from '@radd/shared';

import { ReportingWorkerHost } from '../processors/reporting-worker-host';
import {
  EVENTS_FLUSH_OPTIONS,
  type EventsFlushOptions,
  type FlushResult,
  MenuEventsFlusher,
} from './menu-events-flusher';

/** The scheduler's ID in Valkey; every worker process upserts the same one. */
export const EVENTS_FLUSH_SCHEDULER = 'events.flush';

/**
 * Runs the analytics flush on every tick of a BullMQ job scheduler (every 10 s, ADR-056). A failed
 * tick is not retried: the next tick is the retry, and the stream keeps what was not stored.
 */
@Processor('events.flush', { concurrency: QUEUES['events.flush'].concurrency })
export class EventsFlushProcessor extends ReportingWorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(EventsFlushProcessor.name);

  constructor(
    private readonly flusher: MenuEventsFlusher,
    @InjectQueue('events.flush') private readonly queue: Queue,
    @Inject(EVENTS_FLUSH_OPTIONS) private readonly options: EventsFlushOptions,
  ) {
    super();
  }

  /** Idempotent: upserting the same scheduler from every worker keeps one schedule. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      EVENTS_FLUSH_SCHEDULER,
      { every: this.options.everyMs },
      {
        name: 'events.flush',
        data: {},
        opts: {
          attempts: 1,
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 500 },
        },
      },
    );
    this.logger.log({ everyMs: this.options.everyMs }, 'analytics flush scheduled');
  }

  async process(job: Job): Promise<FlushResult> {
    if (!QUEUES['events.flush'].payload.safeParse(job.data).success) {
      throw new UnrecoverableError('invalid events.flush payload');
    }
    return this.flusher.run();
  }
}
