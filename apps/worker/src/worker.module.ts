import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Redis } from 'ioredis';
import { LoggerModule } from 'nestjs-pino';

import { type LlmClient } from '@radd/ai';
import { loggerOptions } from '@radd/config/logging';
import { type Mailer } from '@radd/mail';
import { DEFAULT_JOB_OPTIONS, QUEUE_PREFIX } from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { AiModule } from './ai/ai.module';
import { AllergenSuggestProcessor } from './allergens/allergen-suggest.processor';
import { EventsFlushModule } from './analytics/events-flush.module';
import { type EventsFlushOptions } from './analytics/menu-events-flusher';
import { EnvModule, type WorkerEnv } from './config/env.module';
import { WorkerDbModule } from './db/db.module';
import { HeartbeatService } from './health/heartbeat.service';
import { ProbeServer } from './health/probe.server';
import { ImportExtractProcessor } from './imports/import-extract.processor';
import { ImportFinalizeProcessor } from './imports/import-finalize.processor';
import { type MenuFilesCleanupOptions } from './imports/menu-files-cleaner';
import { MailModule } from './mail/mail.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { OutboxModule, type OutboxModuleOptions } from './outbox/outbox.module';
import { ImageProcessProcessor } from './processors/image-process.processor';
import { LogoPngProcessor } from './processors/logo-png.processor';
import { NoopProcessor } from './processors/noop.processor';
import { NotifyEmailProcessor } from './processors/notify-email.processor';
import { SessionJoinTimeoutProcessor } from './processors/session-join-timeout.processor';
import { type SessionsHousekeepingOptions } from './sessions/sessions-housekeeper';
import { SessionsHousekeepingModule } from './sessions/sessions-housekeeping.module';
import { StorageModule } from './storage/storage.module';
import { MenuTranslateProcessor } from './translation/menu-translate.processor';
import { createWorkerConnection, WORKER_VALKEY } from './valkey';

/**
 * Queues that have a processor in this phase; the rest gain one as their features land.
 * `outbox.dispatch` is registered by `OutboxModule`, `events.flush` by `EventsFlushModule`,
 * `sessions.housekeeping` by `SessionsHousekeepingModule`, `db.maintenance` by `MaintenanceModule`.
 */
const PROCESSED_QUEUES = [
  'noop',
  'notify.email',
  'image.process',
  'image.logo_png',
  'sessions.join_timeout',
  'import.extract',
  'import.finalize',
  'ai.translate',
  'ai.allergen_suggest',
] as const;

export interface WorkerModuleOptions {
  /** Replaces the configured mail adapter, e.g. with a `MemoryMailer` in tests. */
  mailer?: Mailer;
  /** Replaces the S3 adapter, e.g. with a `MemoryObjectStorage` in tests. */
  storage?: ObjectStorage;
  /** Replaces the configured AI client, e.g. with one on a `MockTransport` in tests. */
  llm?: LlmClient;
  /**
   * Outbox dispatch settings, or `false` to leave it out: only for tests that run without a
   * database. Production always dispatches.
   */
  outbox?: OutboxModuleOptions | false;
  /**
   * Analytics flush settings (ADR-056), or `false` to leave it out: only for tests that run
   * without a database. Production always flushes.
   */
  eventsFlush?: Partial<EventsFlushOptions> | false;
  /**
   * Table sessions' housekeeping settings (ADR-065), or `false` to leave it out: only for tests
   * that run without a database. Production always runs it.
   */
  housekeeping?: Partial<SessionsHousekeepingOptions> | false;
  /**
   * The daily cleanup's settings (ADR-076), or `false` to leave it out: only for tests that run
   * without a database. Production always runs it.
   */
  maintenance?: Partial<MenuFilesCleanupOptions> | false;
}

@Module({})
export class WorkerModule implements OnApplicationShutdown {
  constructor(@Inject(WORKER_VALKEY) private readonly valkey: Redis) {}

  static register(env: WorkerEnv, options: WorkerModuleOptions = {}): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        EnvModule.register(env),
        LoggerModule.forRoot({
          pinoHttp: loggerOptions({
            service: 'worker',
            level: env.LOG_LEVEL,
            pretty: env.APP_ENV === 'local' && env.NODE_ENV !== 'test',
            release: env.GIT_SHA,
          }),
        }),
        BullModule.forRoot({
          connection: createWorkerConnection(env.REDIS_URL, 'radd-worker-bullmq'),
          prefix: QUEUE_PREFIX,
          defaultJobOptions: DEFAULT_JOB_OPTIONS,
        }),
        ...PROCESSED_QUEUES.map((name) => BullModule.registerQueue({ name })),
        MailModule.register(options.mailer),
        StorageModule.register(options.storage),
        AiModule.register(options.llm),
        WorkerDbModule,
        ...(options.outbox === false ? [] : [OutboxModule.register(options.outbox)]),
        ...(options.eventsFlush === false ? [] : [EventsFlushModule.register(options.eventsFlush)]),
        ...(options.housekeeping === false
          ? []
          : [SessionsHousekeepingModule.register(options.housekeeping)]),
        ...(options.maintenance === false ? [] : [MaintenanceModule.register(options.maintenance)]),
      ],
      providers: [
        {
          provide: WORKER_VALKEY,
          useFactory: () => createWorkerConnection(env.REDIS_URL, 'radd-worker'),
        },
        HeartbeatService,
        ProbeServer,
        NoopProcessor,
        NotifyEmailProcessor,
        ImageProcessProcessor,
        LogoPngProcessor,
        SessionJoinTimeoutProcessor,
        ImportExtractProcessor,
        ImportFinalizeProcessor,
        MenuTranslateProcessor,
        AllergenSuggestProcessor,
      ],
      exports: [HeartbeatService, ProbeServer],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.valkey.quit().catch(() => undefined);
  }
}
