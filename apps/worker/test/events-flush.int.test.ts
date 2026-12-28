import { type INestApplicationContext, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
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
import { MemoryMailer } from '@radd/mail';
import {
  encodeMenuEventRecord,
  MENU_EVENTS_STREAM,
  type MenuEventRecord,
  QUEUE_PREFIX,
  uuidv7,
} from '@radd/shared';

import { EVENTS_FLUSH_SCHEDULER } from '../src/analytics/events-flush.processor';
import { DEFAULT_EVENTS_FLUSH, MenuEventsFlusher } from '../src/analytics/menu-events-flusher';
import { WorkerModule } from '../src/worker.module';
import { freePort, testEnv } from './env';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

/**
 * The analytics stream's key is fixed, and Valkey may be shared with the API's tests: this file
 * works in a Valkey database of its own so neither reads the other's events.
 */
function ownDatabase(url: string): string {
  const parsed = new URL(url);
  parsed.pathname = '/7';
  return parsed.toString();
}

describe.skipIf(!runtime.ready)('events.flush (ADR-056)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let valkeyUrl: string;
  let database: TestDatabase;
  let admin: DbHandle;
  /** For assertions on what was stored and to drop a partition; the worker never connects so. */
  let superuser: DbHandle;
  let worker: DbHandle;
  let stream: Redis;
  let organizationId: string;
  let restaurantId: string;
  let otherOrganizationId: string;
  let otherRestaurantId: string;

  const record = (overrides: Partial<MenuEventRecord> = {}): MenuEventRecord => ({
    organizationId,
    restaurantId,
    deviceId: uuidv7(),
    type: 'menu_view',
    dishId: null,
    categoryId: null,
    payload: null,
    locale: 'en',
    occurredAt: new Date().toISOString(),
    ...overrides,
  });

  const append = async (...records: (MenuEventRecord | string)[]) => {
    const ids: string[] = [];
    for (const entry of records) {
      const value = typeof entry === 'string' ? entry : encodeMenuEventRecord(entry);
      ids.push((await stream.xadd(MENU_EVENTS_STREAM.key, '*', MENU_EVENTS_STREAM.field, value))!);
    }
    return ids;
  };

  const stored = async (deviceIds: readonly string[]) =>
    (
      await superuser.pool.query<{ device_id: string; type: string; payload: unknown }>(
        `select device_id::text, type, payload from menu_events
          where device_id = any($1::uuid[]) order by id`,
        [deviceIds],
      )
    ).rows;

  const flusher = (overrides = {}) =>
    new MenuEventsFlusher(worker, stream, { ...DEFAULT_EVENTS_FLUSH, ...overrides });

  const left = async () => stream.xlen(MENU_EVENTS_STREAM.key);

  beforeAll(async () => {
    Logger.overrideLogger(false);
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    valkeyUrl = ownDatabase(valkey.url);
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 2 });
    worker = createDb({ url: database.urls.worker, max: 2 });
    superuser = createDb({ url: database.urls.superuser, max: 1 });
    organizationId = (await createOrganization(admin.db)).id;
    restaurantId = (await createRestaurant(admin.db, organizationId)).id;
    otherOrganizationId = (await createOrganization(admin.db)).id;
    otherRestaurantId = (await createRestaurant(admin.db, otherOrganizationId)).id;
    stream = new Redis(valkeyUrl);
    await stream.del(MENU_EVENTS_STREAM.key);
  });

  afterAll(async () => {
    await stream.del(MENU_EVENTS_STREAM.key);
    await stream.quit();
    await Promise.all([admin.close(), worker.close(), superuser.close()]);
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it("stores each organisation's events as app_worker and empties the stream", async () => {
    const mine = record({ type: 'search', payload: { query: 'hummus', results: 3 } });
    const theirs = record({
      organizationId: otherOrganizationId,
      restaurantId: otherRestaurantId,
      type: 'scan',
    });
    await append(mine, theirs);

    expect(await flusher().run()).toEqual({ read: 2, inserted: 2, dropped: 0 });
    expect(await stored([mine.deviceId, theirs.deviceId])).toEqual([
      { device_id: mine.deviceId, type: 'search', payload: { query: 'hummus', results: 3 } },
      { device_id: theirs.deviceId, type: 'scan', payload: null },
    ]);
    expect(await left()).toBe(0);
    // Nothing is stored twice by the next run.
    expect(await flusher().run()).toEqual({ read: 0, inserted: 0, dropped: 0 });
  });

  it('drops what is not an event, and an event whose restaurant does not exist, alone', async () => {
    const good = record();
    const orphan = record({ restaurantId: uuidv7() });
    await append('not json', JSON.stringify({ type: 'scan' }), good, orphan);

    expect(await flusher().run()).toEqual({ read: 4, inserted: 1, dropped: 3 });
    expect(await stored([good.deviceId, orphan.deviceId])).toHaveLength(1);
    expect(await left()).toBe(0);
  });

  it('creates a missing month partition and stores the event in it', async () => {
    // Next month's partition, as if the database had been idle since before it was made.
    const nextMonth = new Date();
    nextMonth.setUTCDate(1);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const name = `menu_events_y${String(nextMonth.getUTCFullYear())}m${String(
      nextMonth.getUTCMonth() + 1,
    ).padStart(2, '0')}`;
    await superuser.pool.query(`drop table if exists ${name}`);
    const early = record({ occurredAt: new Date(nextMonth.getTime() + 60_000).toISOString() });
    await append(early);

    // The first run checks the partitions before reading; a fresh flusher is a fresh worker.
    const run = flusher();
    expect(await run.run()).toEqual({ read: 1, inserted: 1, dropped: 0 });
    expect(await stored([early.deviceId])).toHaveLength(1);
  });

  it('leaves events it could not store for a later run, which takes them back', async () => {
    const event = record();
    await append(event);
    const broken = createDb({ url: database.urls.worker, max: 1 });
    await broken.close();
    const failing = new MenuEventsFlusher(broken, stream, DEFAULT_EVENTS_FLUSH);

    await expect(failing.run()).rejects.toThrow('analytics flush stored 0 rows, then failed');
    expect(await left()).toBe(1);
    expect(await stored([event.deviceId])).toEqual([]);

    // Read but not acknowledged: only taken back once it has waited (here, at once).
    expect(await flusher().run()).toEqual({ read: 0, inserted: 0, dropped: 0 });
    expect(await flusher({ reclaimIdleMs: 0 }).run()).toEqual({
      read: 1,
      inserted: 1,
      dropped: 0,
    });
    expect(await stored([event.deviceId])).toHaveLength(1);
    expect(await left()).toBe(0);
  });

  it('drains a backlog larger than one batch in one run', async () => {
    const events = Array.from({ length: 5 }, () => record());
    await append(...events);
    expect(await flusher({ batchSize: 2 }).run()).toEqual({ read: 5, inserted: 5, dropped: 0 });
    expect(await stored(events.map((event) => event.deviceId))).toHaveLength(5);
  });

  describe('in the running worker', () => {
    let app: INestApplicationContext | undefined;
    let queue: Queue | undefined;

    afterAll(async () => {
      await app?.close();
      // Leave no schedule behind in a Valkey shared between runs.
      await queue?.removeJobScheduler(EVENTS_FLUSH_SCHEDULER);
      await queue?.close();
    });

    it('stores events on its schedule', async () => {
      const event = record({ type: 'dish_view', dishId: uuidv7() });
      await append(event);
      const env = testEnv({
        DATABASE_URL_WORKER: database.urls.worker,
        REDIS_URL: valkeyUrl,
        WORKER_HEALTH_PORT: String(await freePort()),
      });
      app = await NestFactory.createApplicationContext(
        // A faster tick than production's 10 s, so the test does not wait.
        WorkerModule.register(env, {
          mailer: new MemoryMailer(),
          outbox: false,
          eventsFlush: { everyMs: 200 },
          housekeeping: false,
          maintenance: false,
        }),
        { logger: false },
      );
      await app.init();
      queue = new Queue('events.flush', { connection: { url: valkeyUrl }, prefix: QUEUE_PREFIX });

      for (
        let tries = 0;
        (await stored([event.deviceId])).length === 0 && tries < 100;
        tries += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await stored([event.deviceId])).toHaveLength(1);
      expect(await queue.getJobScheduler(EVENTS_FLUSH_SCHEDULER)).toMatchObject({ every: 200 });
    });
  });
});
