import { randomUUID } from 'node:crypto';

import { CreateBucketCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type JobsOptions, Queue, QueueEvents } from 'bullmq';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startSeaweedfs,
  startValkey,
  type StartedS3,
  type StartedService,
} from '@radd/config/testing';
import { AssetsRepository, createDb, type DbHandle, withTenant } from '@radd/db';
import { createOrganization, createTestDatabase, type TestDatabase } from '@radd/db/testing';
import {
  type AssetKind,
  logoPngKey,
  menuPageKey,
  QUEUE_PREFIX,
  uploadKey,
  uuidv7,
} from '@radd/shared';
import {
  type ObjectInfo,
  type ObjectStorage,
  type PresignedGet,
  type PresignedPut,
  type PresignGetInput,
  type PresignPutInput,
  type PutObjectInput,
  S3ObjectStorage,
} from '@radd/storage';

import { MAINTENANCE_SCHEDULER } from '../src/maintenance/maintenance.processor';
import { type ImageProcessOutcome, variantKey } from '../src/processors/image-process.processor';
import { type LogoPngOutcome } from '../src/processors/logo-png.processor';
import { WorkerModule } from '../src/worker.module';
import { freePort, testEnv } from './env';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres', 'valkey', 's3']);

const MB = 1024 * 1024;

/** The real bucket, with a switch that makes every call fail as during a storage outage. */
class SwitchableStorage implements ObjectStorage {
  failing = false;
  failingDeletes = false;

  constructor(private readonly real: ObjectStorage) {}

  private check(): void {
    if (this.failing) throw new Error('storage unavailable (test)');
  }
  presignPut(input: PresignPutInput): Promise<PresignedPut> {
    this.check();
    return this.real.presignPut(input);
  }
  presignGet(input: PresignGetInput): Promise<PresignedGet> {
    this.check();
    return this.real.presignGet(input);
  }
  head(bucket: string, key: string): Promise<ObjectInfo | null> {
    this.check();
    return this.real.head(bucket, key);
  }
  get(bucket: string, key: string, maxBytes: number): Promise<Uint8Array | null> {
    this.check();
    return this.real.get(bucket, key, maxBytes);
  }
  put(input: PutObjectInput): Promise<void> {
    this.check();
    return this.real.put(input);
  }
  delete(bucket: string, key: string): Promise<void> {
    this.check();
    if (this.failingDeletes) throw new Error('delete refused (test)');
    return this.real.delete(bucket, key);
  }
}

/** A 12 MP phone photo: 4032 × 3024 stored sideways (orientation 6), with a location in EXIF. */
async function phonePhoto() {
  const noise = await sharp({
    create: {
      width: 4032,
      height: 3024,
      channels: 3,
      background: { r: 180, g: 120, b: 60 },
      noise: { type: 'gaussian', mean: 128, sigma: 40 },
    },
  })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return sharp(noise.data, { raw: noise.info })
    .blur(1)
    .jpeg({ quality: 90 })
    .withMetadata({ orientation: 6 })
    .withExif({
      IFD0: { Make: 'RaddCam' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '33/1 53/1 0/1' },
    })
    .toBuffer();
}

describe.skipIf(!runtime.ready)('image.process (P2-T02.b, ADR-040)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let s3: StartedS3;
  let database: TestDatabase;
  let admin: DbHandle;
  let api: DbHandle;
  let direct: S3ObjectStorage;
  let storage: SwitchableStorage;
  let worker: INestApplicationContext;
  let queue: Queue;
  let events: QueueEvents;
  let logoQueue: Queue;
  let logoEvents: QueueEvents;
  let orgId: string;
  const assets = new AssetsRepository();
  // Buckets of their own, so a shared local server never mixes runs.
  const privateBucket = `worker-private-${randomUUID()}`;
  const publicBucket = `worker-public-${randomUUID()}`;

  interface Upload {
    kind?: AssetKind;
    mime: string;
    body: Uint8Array;
    /** What the member declared, when it differs from what was stored. */
    declaredBytes?: number;
    /** Leave the bucket empty, as if the object had been deleted. */
    store?: boolean;
    organizationId?: string;
  }

  /** What the API leaves behind after a completed upload: a pending row and the original. */
  async function uploaded({
    kind = 'image',
    mime,
    body,
    declaredBytes,
    store = true,
    organizationId = orgId,
  }: Upload) {
    const id = uuidv7();
    const row = await withTenant(api.db, organizationId, () =>
      assets.create({
        id,
        kind,
        bucket: privateBucket,
        storageKey: `uploads/${organizationId}/${id}`,
        mime,
        bytes: declaredBytes ?? body.byteLength,
        originalFilename: 'upload',
        uploadedByUserId: null,
      }),
    );
    if (store) {
      await direct.put({ bucket: privateBucket, key: row.storageKey, body, contentType: mime });
    }
    return row;
  }

  async function processAsset(
    assetId: string,
    organizationId = orgId,
    options: JobsOptions = {},
  ): Promise<ImageProcessOutcome> {
    const job = await queue.add(
      'image.process',
      { assetId, organizationId },
      { jobId: `asset-${assetId}-${uuidv7()}`, ...options },
    );
    return (await job.waitUntilFinished(events, 120_000)) as ImageProcessOutcome;
  }

  const rowOf = async (assetId: string) => {
    const { rows } = await admin.pool.query<{
      status: string;
      failure_reason: string | null;
      width: number | null;
      height: number | null;
      thumbhash: string | null;
      variants: { format: string; width: number; key: string; bytes: number }[];
    }>(
      'select status, failure_reason, width, height, thumbhash, variants from assets where id = $1',
      [assetId],
    );
    if (!rows[0]) throw new Error('no asset row');
    return rows[0];
  };

  const variantsStored = async (assetId: string) => {
    const keys = [320, 640, 1280].flatMap((width) =>
      (['avif', 'webp'] as const).map((format) =>
        variantKey({ organizationId: orgId, id: assetId }, width, format),
      ),
    );
    const found = await Promise.all(keys.map((key) => direct.head(publicBucket, key)));
    return found.filter((info) => info !== null).length;
  };

  beforeAll(async () => {
    [postgres, valkey, s3] = await Promise.all([startPostgres(), startValkey(), startSeaweedfs()]);
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 2 });
    api = createDb({ url: database.urls.runtime, max: 2 });
    orgId = (await createOrganization(admin.db)).id;
    direct = new S3ObjectStorage({
      endpoint: s3.url,
      region: 'auto',
      accessKeyId: s3.accessKeyId,
      secretAccessKey: s3.secretAccessKey,
      forcePathStyle: true,
    });
    for (const bucket of [privateBucket, publicBucket]) {
      await direct.client.send(new CreateBucketCommand({ Bucket: bucket }));
    }
    storage = new SwitchableStorage(direct);

    const env = testEnv({
      DATABASE_URL_WORKER: database.urls.worker,
      REDIS_URL: valkey.url,
      S3_ENDPOINT: s3.url,
      S3_ACCESS_KEY_ID: s3.accessKeyId,
      S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
      S3_BUCKET_PRIVATE: privateBucket,
      S3_BUCKET_PUBLIC: publicBucket,
      WORKER_HEALTH_PORT: String(await freePort()),
    });
    worker = await NestFactory.createApplicationContext(
      WorkerModule.register(env, {
        storage,
        outbox: false,
        eventsFlush: false,
        housekeeping: false,
      }),
      { logger: false },
    );
    await worker.init();
    queue = new Queue('image.process', { connection: { url: valkey.url }, prefix: QUEUE_PREFIX });
    events = new QueueEvents('image.process', {
      connection: { url: valkey.url },
      prefix: QUEUE_PREFIX,
    });
    await events.waitUntilReady();
    const connection = { connection: { url: valkey.url }, prefix: QUEUE_PREFIX };
    logoQueue = new Queue('image.logo_png', connection);
    logoEvents = new QueueEvents('image.logo_png', connection);
    await logoEvents.waitUntilReady();
  }, 180_000);

  afterAll(async () => {
    await worker.close();
    await events.close();
    await queue.close();
    await logoEvents.close();
    await logoQueue.close();
    direct.close();
    await Promise.all([admin.close(), api.close()]);
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop(), s3.stop()]);
  });

  it('publishes a 12 MP phone photo: upright, small, without its location', async () => {
    const photo = await phonePhoto();
    expect(photo.byteLength).toBeLessThan(10 * MB);
    const asset = await uploaded({ mime: 'image/jpeg', body: photo });

    await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'ready', variants: 6 });

    const row = await rowOf(asset.id);
    expect(row).toMatchObject({ status: 'ready', failure_reason: null, width: 3024, height: 4032 });
    expect(row.thumbhash).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(row.variants.map((variant) => `${variant.format}:${String(variant.width)}`)).toEqual([
      'avif:320',
      'webp:320',
      'avif:640',
      'webp:640',
      'avif:1280',
      'webp:1280',
    ]);

    for (const variant of row.variants) {
      expect(variant.key).toBe(variantKey(asset, variant.width, variant.format));
      const head = await direct.client.send(
        new HeadObjectCommand({ Bucket: publicBucket, Key: variant.key }),
      );
      expect(head.ContentType).toBe(`image/${variant.format}`);
      expect(head.CacheControl).toBe('public, max-age=31536000, immutable');
      expect(head.ContentLength).toBe(variant.bytes);

      const body = await direct.get(publicBucket, variant.key, 5 * MB);
      if (!body) throw new Error(`variant ${variant.key} missing`);
      const metadata = await sharp(body).metadata();
      expect(metadata.width).toBe(variant.width);
      expect(metadata.height).toBeGreaterThan(variant.width);
      expect(metadata.exif).toBeUndefined();
      expect(Buffer.from(body).includes('RaddCam')).toBe(false);
    }
    // The quick check of plan §P2-T02: under 150 KB at 640 w in AVIF.
    const avif640 = row.variants.find(
      (variant) => variant.format === 'avif' && variant.width === 640,
    );
    expect(avif640?.bytes).toBeLessThan(150 * 1024);
    // The original stays private and unchanged.
    await expect(direct.head(privateBucket, asset.storageKey)).resolves.toMatchObject({
      contentLength: photo.byteLength,
    });
  });

  it('runs once: a repeated job finds the asset done and changes nothing', async () => {
    const png = await sharp({
      create: { width: 400, height: 300, channels: 4, background: '#2a7f62' },
    })
      .png()
      .toBuffer();
    const asset = await uploaded({ mime: 'image/png', body: png });
    await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'ready', variants: 4 });
    const first = await rowOf(asset.id);
    await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'skipped' });
    expect(await rowOf(asset.id)).toEqual(first);
  });

  it('makes no variants of a PDF or a spreadsheet, only checks their bytes', async () => {
    const pdf = await uploaded({
      kind: 'pdf',
      mime: 'application/pdf',
      body: Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n'),
    });
    const csv = await uploaded({
      kind: 'spreadsheet',
      mime: 'text/csv',
      body: Buffer.from('name,price\nFattoush,850\n'),
    });
    for (const asset of [pdf, csv]) {
      await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'ready', variants: 0 });
      expect(await rowOf(asset.id)).toMatchObject({
        status: 'ready',
        width: null,
        thumbhash: null,
        variants: [],
      });
    }
  });

  it.each([
    [
      'type_mismatch',
      'a PNG declared as JPEG',
      async () =>
        uploaded({
          mime: 'image/jpeg',
          body: await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
            .png()
            .toBuffer(),
        }),
    ],
    [
      'type_mismatch',
      'an HTML page declared as PDF',
      () =>
        uploaded({
          kind: 'pdf',
          mime: 'application/pdf',
          body: Buffer.from('<!DOCTYPE html><script>alert(1)</script>'),
        }),
    ],
    [
      'unreadable',
      'a JPEG cut in half',
      async () => {
        const photo = await sharp({
          create: { width: 600, height: 400, channels: 3, background: '#a33' },
        })
          .jpeg()
          .toBuffer();
        return uploaded({ mime: 'image/jpeg', body: photo.subarray(0, photo.length / 2) });
      },
    ],
    [
      'size_mismatch',
      'a stored file of another size than declared',
      () =>
        uploaded({
          kind: 'pdf',
          mime: 'application/pdf',
          body: Buffer.from('%PDF-1.7'),
          declaredBytes: 99,
        }),
    ],
    [
      'too_large',
      'a stored file over the kind’s limit',
      () =>
        uploaded({ kind: 'spreadsheet', mime: 'text/csv', body: Buffer.alloc(5 * MB + 1, 0x61) }),
    ],
    [
      'missing',
      'an upload whose file is gone',
      () =>
        uploaded({
          kind: 'pdf',
          mime: 'application/pdf',
          body: Buffer.from('%PDF-'),
          store: false,
        }),
    ],
  ])('fails the asset as %s: %s', async (reason, _name, make) => {
    const asset = await make();
    await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'failed', reason });
    expect(await rowOf(asset.id)).toMatchObject({
      status: 'failed',
      failure_reason: reason,
      variants: [],
    });
    expect(await variantsStored(asset.id)).toBe(0);
  });

  describe('menu pages (P6-T02.a, ADR-076)', () => {
    const menuPage = (body: Uint8Array, mime = 'image/jpeg') =>
      uploaded({ kind: 'menu_page', mime, body });

    /** Every object of the asset, wherever it is, by listing the buckets themselves. */
    async function objectsOf(assetId: string) {
      const list = async (bucket: string) =>
        (await direct.client.send(new ListObjectsV2Command({ Bucket: bucket }))).Contents ?? [];
      const [open, closed] = await Promise.all([list(publicBucket), list(privateBucket)]);
      const keys = (objects: { Key?: string | undefined }[]) =>
        objects.map((object) => object.Key ?? '').filter((name) => name.includes(assetId));
      return { public: keys(open), private: keys(closed) };
    }

    const storedAs = async (assetId: string) => {
      const { rows } = await admin.pool.query<Record<string, unknown>>(
        'select status, storage_key, mime, bytes, page_count, width, height from assets where id = $1',
        [assetId],
      );
      return rows[0];
    };

    it('keeps one clean private copy of a photo: nothing public, no original, no location', async () => {
      const photo = await phonePhoto();
      const asset = await menuPage(photo);
      await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'ready', variants: 0 });

      const key = menuPageKey(orgId, asset.id);
      await expect(objectsOf(asset.id)).resolves.toEqual({ public: [], private: [key] });
      const body = await direct.get(privateBucket, key, 10 * MB);
      if (!body) throw new Error('no copy');
      expect(await storedAs(asset.id)).toEqual({
        status: 'ready',
        storage_key: key,
        mime: 'image/jpeg',
        bytes: body.byteLength,
        page_count: 1,
        width: 1932,
        height: 2576,
      });
      expect((await rowOf(asset.id)).variants).toEqual([]);
      const metadata = await sharp(body).metadata();
      expect(metadata).toMatchObject({ width: 1932, height: 2576 });
      expect(metadata.exif).toBeUndefined();
      expect(Buffer.from(body).includes('RaddCam')).toBe(false);
    });

    it('refuses a page too small to read, and one that is no picture, and keeps neither', async () => {
      const small = await sharp({
        create: { width: 599, height: 900, channels: 3, background: '#fff' },
      })
        .jpeg()
        .toBuffer();
      for (const [body, reason] of [
        [small, 'too_small'],
        [Buffer.from('<script>alert(1)</script>'), 'type_mismatch'],
      ] as const) {
        const asset = await menuPage(body);
        await expect(processAsset(asset.id)).resolves.toEqual({ outcome: 'failed', reason });
        await expect(objectsOf(asset.id)).resolves.toEqual({ public: [], private: [] });
      }
    });

    it('comes back for the original when storage would not delete it', async () => {
      const page = await sharp({
        create: { width: 700, height: 900, channels: 3, background: '#fff' },
      })
        .jpeg()
        .toBuffer();
      const asset = await menuPage(page);
      storage.failingDeletes = true;
      const job = processAsset(asset.id, orgId, {
        attempts: 5,
        backoff: { type: 'fixed', delay: 300 },
      });
      try {
        await vi.waitFor(async () => {
          expect(await storedAs(asset.id)).toMatchObject({ status: 'ready' });
        }, 10_000);
        expect((await objectsOf(asset.id)).private).toContain(uploadKey(orgId, asset.id));
      } finally {
        storage.failingDeletes = false;
      }
      await expect(job).resolves.toEqual({ outcome: 'skipped' });
      await expect(objectsOf(asset.id)).resolves.toEqual({
        public: [],
        private: [menuPageKey(orgId, asset.id)],
      });
    });

    it('deletes a page nobody imported with the daily job, scheduled by the clock', async () => {
      const connection = { connection: { url: valkey.url }, prefix: QUEUE_PREFIX };
      const daily = new Queue('db.maintenance', connection);
      const done = new QueueEvents('db.maintenance', connection);
      try {
        await done.waitUntilReady();
        await expect(daily.getJobScheduler(MAINTENANCE_SCHEDULER)).resolves.toMatchObject({
          pattern: '0 3 * * *',
          tz: 'UTC',
        });
        const page = await sharp({
          create: { width: 700, height: 900, channels: 3, background: '#fff' },
        })
          .jpeg()
          .toBuffer();
        const asset = await menuPage(page);
        await processAsset(asset.id);
        await admin.pool.query(
          `update assets set created_at = now() - interval '8 days' where id = $1`,
          [asset.id],
        );
        const job = await daily.add('db.maintenance', {});
        await expect(job.waitUntilFinished(done, 30_000)).resolves.toEqual({
          imports: 0,
          unusedFiles: 1,
          failed: 0,
        });
        await expect(objectsOf(asset.id)).resolves.toEqual({ public: [], private: [] });
      } finally {
        await daily.removeJobScheduler(MAINTENANCE_SCHEDULER);
        await done.close();
        await daily.close();
      }
    });

    it('counts the parts of a CSV menu, and refuses one with nothing to read', async () => {
      const csv = (text: string) =>
        uploaded({ kind: 'spreadsheet', mime: 'text/csv', body: Buffer.from(text) });
      const long = await csv(`Name;Price\n${'حمص;4,50\n'.repeat(201)}`);
      await expect(processAsset(long.id)).resolves.toEqual({ outcome: 'ready', variants: 0 });
      expect(await storedAs(long.id)).toMatchObject({
        page_count: 3,
        storage_key: long.storageKey,
      });

      const empty = await csv('Name,Price\n');
      await expect(processAsset(empty.id)).resolves.toEqual({
        outcome: 'failed',
        reason: 'unreadable',
      });
    });
  });

  it('never processes another organisation’s asset', async () => {
    const otherOrg = (await createOrganization(admin.db)).id;
    const asset = await uploaded({
      kind: 'pdf',
      mime: 'application/pdf',
      body: Buffer.from('%PDF-1.7'),
      organizationId: otherOrg,
    });
    // A payload naming the wrong organisation: Row Level Security hides the asset.
    await expect(processAsset(asset.id, orgId)).resolves.toEqual({ outcome: 'skipped' });
    expect(await rowOf(asset.id)).toMatchObject({ status: 'pending' });
    await expect(processAsset(asset.id, otherOrg)).resolves.toEqual({
      outcome: 'ready',
      variants: 0,
    });
  });

  it('retries a storage outage, and fails the asset after the last attempt', async () => {
    const asset = await uploaded({
      kind: 'pdf',
      mime: 'application/pdf',
      body: Buffer.from('%PDF-1.7'),
    });
    storage.failing = true;
    try {
      await expect(
        processAsset(asset.id, orgId, { attempts: 2, backoff: { type: 'fixed', delay: 50 } }),
      ).rejects.toThrow(/storage unavailable/);
    } finally {
      storage.failing = false;
    }
    expect(await rowOf(asset.id)).toMatchObject({
      status: 'failed',
      failure_reason: 'processing_failed',
    });
  });

  it('recovers when the outage ends before the last attempt', async () => {
    const asset = await uploaded({
      kind: 'pdf',
      mime: 'application/pdf',
      body: Buffer.from('%PDF-1.7'),
    });
    storage.failing = true;
    const job = processAsset(asset.id, orgId, {
      attempts: 3,
      backoff: { type: 'fixed', delay: 500 },
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    storage.failing = false;
    await expect(job).resolves.toEqual({ outcome: 'ready', variants: 0 });
  });

  async function logoCopy(assetId: string, organizationId = orgId): Promise<LogoPngOutcome> {
    const job = await logoQueue.add(
      'image.logo_png',
      { assetId, organizationId },
      { jobId: `logo-png-${assetId}-${uuidv7()}` },
    );
    return (await job.waitUntilFinished(logoEvents, 60_000)) as LogoPngOutcome;
  }

  it('copies a processed logo as a PNG for the table tents, transparency kept (ADR-043)', async () => {
    const logo = await sharp({
      create: { width: 1600, height: 800, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([
        {
          input: Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="800"><circle cx="800" cy="400" r="300" fill="#c0392b"/></svg>',
          ),
        },
      ])
      .png()
      .toBuffer();
    const asset = await uploaded({ mime: 'image/png', body: logo });
    await expect(processAsset(asset.id)).resolves.toMatchObject({ outcome: 'ready' });

    const first = await logoCopy(asset.id);
    expect(first.outcome).toBe('written');
    const key = logoPngKey(orgId, asset.id);
    const stored = await direct.get(publicBucket, key, 10 * MB);
    if (!stored) throw new Error('no PNG copy');
    const meta = await sharp(stored).metadata();
    expect(meta).toMatchObject({ format: 'png', width: 600, height: 300, hasAlpha: true });
    const head = await direct.client.send(
      new HeadObjectCommand({ Bucket: publicBucket, Key: key }),
    );
    expect(head.ContentType).toBe('image/png');

    // Safe to run twice: the same picture under the same key.
    await expect(logoCopy(asset.id)).resolves.toEqual(first);
  });

  it('skips a logo that is not a processed image of the organisation', async () => {
    const pending = await uploaded({
      mime: 'image/png',
      body: Buffer.from('not yet'),
      store: false,
    });
    const pdf = await uploaded({
      kind: 'pdf',
      mime: 'application/pdf',
      body: Buffer.from('%PDF-1.7'),
    });
    await processAsset(pdf.id);
    const other = (await createOrganization(admin.db)).id;
    for (const [assetId, organizationId] of [
      [pending.id, orgId],
      [pdf.id, orgId],
      [pdf.id, other],
      [uuidv7(), orgId],
    ] as const) {
      await expect(logoCopy(assetId, organizationId)).resolves.toEqual({ outcome: 'skipped' });
      expect(await direct.head(publicBucket, logoPngKey(organizationId, assetId))).toBeNull();
    }
  });
});
