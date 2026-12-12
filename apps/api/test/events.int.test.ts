import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startValkey,
  type StartedService,
} from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import { runSeed, SEED_IDS } from '@radd/db/seed';
import { createRestaurant, createTestDatabase, type TestDatabase } from '@radd/db/testing';
import { MemoryMailer } from '@radd/mail';
import {
  decodeMenuEventRecord,
  MENU_EVENTS_STREAM,
  type MenuEventRecord,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { signDinerDevice } from '../src/public/diner-device-cookie';
import { randomIp } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const DINER = 'http://localhost:3000';

/**
 * The analytics stream's key is fixed and Valkey may be shared with the worker's tests: this file
 * works in a Valkey database of its own so neither reads the other's events.
 */
function ownDatabase(url: string): string {
  const parsed = new URL(url);
  parsed.pathname = '/6';
  return parsed.toString();
}

describe.skipIf(!runtime.ready)('POST /v1/public/events (P3-T07.a, ADR-056)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let redis: Redis;
  let app: NestFastifyApplication;
  let deviceSecret: string;
  let dishId: string;
  let categoryId: string;
  const restaurantId = SEED_IDS.restaurant;

  const newDevice = () => {
    const id = uuidv7();
    return { id, cookie: `rm_dev=${signDinerDevice(id, deviceSecret)}` };
  };

  const post = (
    cookie: string | undefined,
    payload: unknown,
    contentType = 'application/json',
    ip = randomIp(),
  ) =>
    app.inject({
      method: 'POST',
      url: '/v1/public/events',
      headers: {
        origin: DINER,
        'content-type': contentType,
        ...(cookie ? { cookie } : {}),
      },
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
      remoteAddress: ip,
    });

  const event = (type: string, extra: Record<string, unknown> = {}) => ({
    id: uuidv7(),
    type,
    occurredAt: new Date().toISOString(),
    locale: 'en',
    ...extra,
  });

  /** What the stream holds for a device, in order. */
  const streamed = async (deviceId: string): Promise<MenuEventRecord[]> => {
    const entries = await redis.xrange(MENU_EVENTS_STREAM.key, '-', '+');
    return entries
      .map(([, fields]) => decodeMenuEventRecord(fields[1]))
      .filter((record): record is MenuEventRecord => record?.deviceId === deviceId);
  };

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    const valkeyUrl = ownDatabase(valkey.url);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
    redis = new Redis(valkeyUrl);
    await redis.del(MENU_EVENTS_STREAM.key);
    const env = testEnv({
      DATABASE_URL: database.urls.runtime,
      DATABASE_URL_ADMIN: database.urls.admin,
      REDIS_URL: valkeyUrl,
      DINER_PUBLIC_URL: DINER,
    });
    await runSeed({
      runtimeUrl: database.urls.runtime,
      adminUrl: database.urls.admin,
      authSecret: env.BETTER_AUTH_SECRET,
      appEnv: 'test',
    });
    const { rows } = await sql.pool.query<{ dish: string; category: string }>(
      `select (select k from jsonb_object_keys(snapshot->'items') k limit 1) as dish,
              snapshot->'categories'->0->>'id' as category
         from menu_versions where restaurant_id = $1 order by version desc limit 1`,
      [restaurantId],
    );
    dishId = rows[0]?.dish ?? '';
    categoryId = rows[0]?.category ?? '';
    deviceSecret = env.DEVICE_COOKIE_SECRET;
    app = await createApp(env, {
      mailer: new MemoryMailer(),
      auth: { rateLimit: false, codeRequestLimit: false },
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await redis.del(MENU_EVENTS_STREAM.key);
    redis.disconnect();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('queues the events of a live menu with the device and nothing about the person', async () => {
    expect(dishId).not.toBe('');
    const device = newDevice();
    const res = await post(device.cookie, {
      restaurantId,
      events: [
        event('scan'),
        event('menu_view'),
        event('category_view', { categoryId }),
        event('dish_view', { dishId }),
        event('search', { query: '  Hummus 70123456 ', results: 2 }),
        event('filter', { diets: ['vegan'], avoid: ['tree_nuts'], maxPrice: null, maxSpice: 1 }),
      ],
    });
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json()).toEqual({ accepted: 6 });
    expect(res.headers['cache-control']).toBe('no-store');

    const records = await streamed(device.id);
    expect(records.map((record) => record.type)).toEqual([
      'scan',
      'menu_view',
      'category_view',
      'dish_view',
      'search',
      'filter',
    ]);
    expect(records[0]).toMatchObject({
      organizationId: SEED_IDS.organization,
      restaurantId,
      deviceId: device.id,
      locale: 'en',
    });
    expect(records[2]?.categoryId).toBe(categoryId);
    expect(records[3]?.dishId).toBe(dishId);
    // A phone number typed into search is not kept.
    expect(records[4]?.payload).toEqual({ query: 'hummus', results: 2 });
    // No address, browser or other detail of the person travels with an event.
    for (const record of records) {
      expect(Object.keys(record).sort()).toEqual(
        [
          'categoryId',
          'deviceId',
          'dishId',
          'locale',
          'occurredAt',
          'organizationId',
          'payload',
          'restaurantId',
          'type',
        ].sort(),
      );
    }
  });

  it('counts a resent batch once and a scan once a day per phone', async () => {
    const device = newDevice();
    const batch = { restaurantId, events: [event('menu_view'), event('scan')] };
    expect((await post(device.cookie, batch)).json()).toEqual({ accepted: 2 });
    expect((await post(device.cookie, batch)).json()).toEqual({ accepted: 0 });
    expect((await post(device.cookie, { restaurantId, events: [event('scan')] })).json()).toEqual({
      accepted: 0,
    });
    expect((await streamed(device.id)).map((record) => record.type)).toEqual(['menu_view', 'scan']);
  });

  it("drops an event about another menu's dish, or from long ago, and keeps the rest", async () => {
    const device = newDevice();
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const res = await post(device.cookie, {
      restaurantId,
      events: [
        event('dish_view', { dishId: uuidv7() }),
        event('menu_view', { occurredAt: old }),
        { type: 'nonsense' },
        event('dish_view', { dishId }),
      ],
    });
    expect(res.json()).toEqual({ accepted: 1 });
    expect((await streamed(device.id)).map((record) => record.dishId)).toEqual([dishId]);
  });

  it("takes a beacon's text/plain body", async () => {
    const device = newDevice();
    const res = await post(
      device.cookie,
      JSON.stringify({ restaurantId, events: [event('menu_view')] }),
      'text/plain;charset=UTF-8',
    );
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json()).toEqual({ accepted: 1 });
  });

  it('keeps nothing for a restaurant whose menu is not live', async () => {
    const device = newDevice();
    const draft = await createRestaurant(sql.db, SEED_IDS.organization);
    const res = await post(device.cookie, { restaurantId: draft.id, events: [event('scan')] });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ accepted: 0 });
    expect(await streamed(device.id)).toEqual([]);
  });

  it('refuses a phone without a genuine device cookie', async () => {
    const batch = { restaurantId, events: [event('menu_view')] };
    const missing = await post(undefined, batch);
    expect(missing.statusCode).toBe(401);
    expect(missing.json()).toMatchObject({ code: 'DEVICE_REQUIRED' });
    const forged = await post(`rm_dev=${uuidv7()}.forged`, batch);
    expect(forged.statusCode).toBe(401);
  });

  it('refuses a malformed batch', async () => {
    const device = newDevice();
    for (const payload of [
      { restaurantId, events: [] },
      { restaurantId, events: Array.from({ length: 51 }, () => event('menu_view')) },
      { restaurantId: 'x', events: [event('menu_view')] },
      { restaurantId, events: [event('menu_view')], extra: true },
      'not json',
    ]) {
      const res = await post(device.cookie, payload);
      expect(res.statusCode, JSON.stringify(payload).slice(0, 40)).toBe(400);
    }
  });

  it('lets a phone send 10 batches a minute', async () => {
    const device = newDevice();
    for (let n = 0; n < 10; n += 1) {
      const res = await post(device.cookie, { restaurantId, events: [event('menu_view')] });
      expect(res.statusCode).toBe(202);
    }
    const blocked = await post(device.cookie, { restaurantId, events: [event('menu_view')] });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Another phone is not held back.
    expect(
      (await post(newDevice().cookie, { restaurantId, events: [event('menu_view')] })).statusCode,
    ).toBe(202);
  });

  it('keeps at most 3,000 events a minute from one address, whatever devices it holds (security review of Phase 3, M2)', async () => {
    const address = randomIp();
    const fifty = () => Array.from({ length: 50 }, () => event('dish_view', { dishId }));
    const kept: number[] = [];
    // 60 cookies, one batch each: the devices' own limits never come into it.
    for (let n = 0; n < 60; n += 1) {
      const res = await post(
        newDevice().cookie,
        { restaurantId, events: fifty() },
        undefined,
        address,
      );
      expect(res.statusCode, res.body).toBe(202);
      kept.push(res.json<{ accepted: number }>().accepted);
    }
    expect(kept.reduce((sum, n) => sum + n, 0)).toBe(3_000);

    const device = newDevice();
    const refused = await post(
      device.cookie,
      { restaurantId, events: fifty() },
      undefined,
      address,
    );
    expect(refused.statusCode, refused.body).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(await streamed(device.id)).toEqual([]);
    // A batch with nothing to keep costs the address nothing, and another address is unaffected.
    expect(
      (
        await post(
          newDevice().cookie,
          { restaurantId, events: [event('dish_view', { dishId: uuidv7() })] },
          undefined,
          address,
        )
      ).statusCode,
    ).toBe(202);
    expect((await post(device.cookie, { restaurantId, events: fifty() })).statusCode).toBe(202);
  });
});
