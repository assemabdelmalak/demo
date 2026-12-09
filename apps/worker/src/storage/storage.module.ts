import {
  type DynamicModule,
  Global,
  Inject,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { type ObjectStorage, S3ObjectStorage, s3ConfigFromEnv } from '@radd/storage';

import { WORKER_ENV, type WorkerEnv } from '../config/env.module';

/** The worker's object storage (ADR-040): reads originals, writes the processed variants. */
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

@Global()
@Module({})
export class StorageModule implements OnApplicationShutdown {
  constructor(@Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage) {}

  /** `storage` replaces the S3 adapter, e.g. a `MemoryObjectStorage` in tests. */
  static register(storage?: ObjectStorage): DynamicModule {
    return {
      module: StorageModule,
      providers: [
        storage
          ? { provide: OBJECT_STORAGE, useValue: storage }
          : {
              provide: OBJECT_STORAGE,
              inject: [WORKER_ENV],
              useFactory: (env: WorkerEnv): ObjectStorage =>
                new S3ObjectStorage(s3ConfigFromEnv(env)),
            },
      ],
      exports: [OBJECT_STORAGE],
    };
  }

  onApplicationShutdown(): void {
    if (this.storage instanceof S3ObjectStorage) this.storage.close();
  }
}
