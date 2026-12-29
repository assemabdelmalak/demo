import { type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue, QueueEvents } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startValkey,
  type StartedService,
} from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import {
  createOrganization,
  createRestaurant,
  createTestDatabase,
  type TestDatabase,
} from '@radd/db/testing';
import {
  draftDishes,
  importDraftSchema,
  importedPageSchema,
  menuPageKey,
  QUEUE_PREFIX,
  uuidv7,
} from '@radd/shared';
import { MemoryObjectStorage } from '@radd/storage';

import { WorkerModule } from '../src/worker.module';
import { freePort, testEnv } from './env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

describe.skipIf(!runtime.ready)('import.extract through the queue, on the stand-in', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: INestApplicationContext;
  let queue: Queue;
  let events: QueueEvents;
  const storage = new MemoryObjectStorage();

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 1 });
    const env = testEnv({
      DATABASE_URL_WORKER: database.urls.worker,
      REDIS_URL: valkey.url,
      WORKER_HEALTH_PORT: String(await freePort()),
      AI_PROVIDER: 'mock',
    });
    worker = await NestFactory.createApplicationContext(
      WorkerModule.register(env, {
        storage,
        outbox: false,
        eventsFlush: false,
        housekeeping: false,
        maintenance: false,
      }),
      { logger: false },
    );
    await worker.init();
    const connection = { url: valkey.url };
    queue = new Queue('import.extract', { connection, prefix: QUEUE_PREFIX });
    events = new QueueEvents('import.extract', { connection, prefix: QUEUE_PREFIX });
    await events.waitUntilReady();
  });

  afterAll(async () => {
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await worker.close();
    await admin.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  /** An import of one photo, as the API leaves it. */
  async function onePage(orgId: string, restaurantId: string) {
    const [importId, pageId, assetId] = [uuidv7(), uuidv7(), uuidv7()];
    const key = menuPageKey(orgId, assetId);
    storage.store('radd-private', key, new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg');
    await admin.pool.query(
      `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, status, page_count)
       values ($1, $2, 'menu_page', 'radd-private', $3, 'image/jpeg', 3, 'ready', 1)`,
      [assetId, orgId, key],
    );
    await admin.pool.query(
      `insert into import_jobs (id, organization_id, restaurant_id, source_asset_ids, options)
       values ($1, $2, $3, $4, '{"targetLocales":["ar","en"]}')`,
      [importId, orgId, restaurantId, [assetId]],
    );
    await admin.pool.query(
      `insert into import_job_pages (id, organization_id, restaurant_id, import_job_id, asset_id, page_index)
       values ($1, $2, $3, $4, $5, 0)`,
      [pageId, orgId, restaurantId, importId, assetId],
    );
    return { importId, pageId };
  }

  it('keeps no word of a menu when a job fails (security review of Phase 6)', async () => {
    const org = await createOrganization(admin.db);
    const restaurant = await createRestaurant(admin.db, org.id);
    const { importId, pageId } = await onePage(org.id, restaurant.id);
    // As Drizzle words a statement that failed, with every value it was sent.
    const get = vi
      .spyOn(storage, 'get')
      .mockRejectedValue(new Error('Failed query: update "x"\nparams: {"name":"Hummus Beiruti"}'));
    try {
      const job = await queue.add('import.extract', { organizationId: org.id, importId, pageId });
      await expect(job.waitUntilFinished(events, 20_000)).rejects.toThrow('Failed query');
      const kept = JSON.stringify((await queue.getJob(job.id ?? ''))?.toJSON());
      expect(kept).toContain('params: [redacted]');
      expect(kept).not.toContain('Beiruti');
    } finally {
      get.mockRestore();
    }
  });

  it('reads a page end to end, within the month’s limit', async () => {
    const org = await createOrganization(admin.db);
    const restaurant = await createRestaurant(admin.db, org.id);
    const { importId, pageId } = await onePage(org.id, restaurant.id);

    const job = await queue.add('import.extract', { organizationId: org.id, importId, pageId });
    await expect(job.waitUntilFinished(events, 20_000)).resolves.toEqual({
      outcome: 'read',
      dishes: 8,
      flagged: 2,
    });
    const { rows } = await admin.pool.query<{ result: unknown; cost: number; spent: number }>(
      `select p.result, (p.usage->>'costMicros')::int as cost,
              (select ai_cost_micros::int from usage_counters where organization_id = $2) as spent
         from import_job_pages p where p.id = $1`,
      [pageId, org.id],
    );
    expect(importedPageSchema.parse(rows[0]?.result).categories).toHaveLength(2);
    // The stand-in goes through the money guard, whose books agree with the page's own.
    expect(rows[0]?.cost).toBeGreaterThan(0);
    expect(rows[0]?.spent).toBe(rows[0]?.cost);

    // The last page queued the next step by itself, and the draft is open for review.
    const importRow = () =>
      admin.pool.query<{ status: string; draft: unknown }>(
        'select status, draft from import_jobs where id = $1',
        [importId],
      );
    await vi.waitFor(
      async () => {
        expect((await importRow()).rows[0]?.status).toBe('needs_review');
      },
      {
        timeout: 20_000,
        interval: 200,
      },
    );
    const draft = importDraftSchema.parse((await importRow()).rows[0]?.draft);
    expect(draftDishes(draft)).toHaveLength(8);
    // The stand-in translated what the page has in one language only.
    expect(draft.translationFailure).toBeNull();
    expect(draftDishes(draft)[0]).toMatchObject({
      name: { en: 'Hummus', ar: 'حمّص' },
      description: { en: 'Chickpeas, tahini and lemon', ar: 'حمّص، طحينة وليمون' },
      translationMeta: { description: { ar: 'machine' } },
    });
    // And it looked at the allergens of every dish that is not left out.
    expect(draft.suggestionFailure).toBeNull();
    expect(draftDishes(draft)[0]?.suggestions).toMatchObject([
      { allergen: 'sesame', status: 'contains' },
    ]);
    expect(draftDishes(draft).every(({ suggestions }) => suggestions !== null)).toBe(true);
  });
});
