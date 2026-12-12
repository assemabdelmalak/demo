import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';

import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { EventsFlushProcessor } from './events-flush.processor';
import {
  DEFAULT_EVENTS_FLUSH,
  EVENTS_FLUSH_OPTIONS,
  EVENTS_FLUSH_VALKEY,
  type EventsFlushOptions,
  MenuEventsFlusher,
} from './menu-events-flusher';

/**
 * Analytics (ADR-056): the `events.flush` scheduler, its processor and the Valkey connection it
 * reads the stream with. That connection fails fast, unlike BullMQ's blocking one, so a flush
 * never hangs on Valkey.
 */
@Module({})
export class EventsFlushModule implements OnApplicationShutdown {
  constructor(@Inject(EVENTS_FLUSH_VALKEY) private readonly valkey: Redis) {}

  static register(options: Partial<EventsFlushOptions> = {}): DynamicModule {
    const resolved: EventsFlushOptions = { ...DEFAULT_EVENTS_FLUSH, ...options };
    return {
      module: EventsFlushModule,
      imports: [BullModule.registerQueue({ name: 'events.flush' })],
      providers: [
        {
          provide: EVENTS_FLUSH_VALKEY,
          inject: [WORKER_ENV],
          useFactory: (env: WorkerEnv) =>
            new Redis(env.REDIS_URL, {
              connectionName: 'radd-worker-analytics',
              maxRetriesPerRequest: 1,
              commandTimeout: 5_000,
            }),
        },
        { provide: EVENTS_FLUSH_OPTIONS, useValue: resolved },
        MenuEventsFlusher,
        EventsFlushProcessor,
      ],
      exports: [MenuEventsFlusher],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.valkey.quit().catch(() => undefined);
  }
}
