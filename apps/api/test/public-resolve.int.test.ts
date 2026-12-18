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
import { createTestDatabase, type TestDatabase } from '@radd/db/testing';
import { MemoryMailer } from '@radd/mail';
import {
  type DiningTableView,
  menuCache,
  type PublicRestaurant,
  type PublicTable,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { signDinerDevice } from '../src/public/diner-device-cookie';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const DINER = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `resolve-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

describe.skipIf(!runtime.ready)('public resolve routes and the device cookie (P3-T01.a)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let redis: Redis;
  let app: NestFastifyApplication;
  let deviceSecret: string;
  const mailer = new MemoryMailer();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });
  const base = (rid: string) => `/v1/restaurants/${rid}`;

  async function owner(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const created = await client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    return client;
  }

  /** A restaurant with one dish, published, an area and two tables (one inactive). */
  async function liveRestaurant(client: TestBrowser) {
    const slug = nextSlug();
    const res = await client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    const category = await client.post(`${base(rid)}/categories`, { name: { en: 'Mezze' } }, key());
    expect(category.statusCode, category.body).toBe(201);
    const dish = await client.post(
      `${base(rid)}/items`,
      {
        categoryId: category.json<{ id: string }>().id,
        name: { en: 'Hummus' },
        basePriceMinor: 650,
      },
      key(),
    );
    expect(dish.statusCode, dish.body).toBe(201);
    const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const area = await client.post(
      `${base(rid)}/areas`,
      { name: { en: 'Terrace', ar: 'التراس' } },
      key(),
    );
    expect(area.statusCode, area.body).toBe(201);
    const table = async (label: string, isActive: boolean) => {
      const made = await client.post(
        `${base(rid)}/tables`,
        { label, areaId: area.json<{ id: string }>().id, isActive },
        key(),
      );
      expect(made.statusCode, made.body).toBe(201);
      return made.json<DiningTableView>();
    };
    return {
      rid,
      slug,
      dishId: dish.json<{ id: string }>().id,
      t12: await table('12', true),
      t13: await table('13', false),
    };
  }

  const get = (url: string, headers: Record<string, string> = {}, ip = randomIp()) =>
    app.inject({ method: 'GET', url, headers, remoteAddress: ip });
  const device = (headers: Record<string, string> = {}, ip = randomIp()) =>
    app.inject({ method: 'POST', url: '/v1/public/devices', headers, remoteAddress: ip });
  const cookieOf = (res: { headers: Record<string, unknown> }) => {
    const header = res.headers['set-cookie'];
    const value: unknown = Array.isArray(header) ? (header as unknown[])[0] : header;
    if (typeof value !== 'string') throw new Error('no cookie set');
    return value;
  };

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
    redis = new Redis(valkey.url);
    const env = testEnv({
      DATABASE_URL: database.urls.runtime,
      DATABASE_URL_ADMIN: database.urls.admin,
      REDIS_URL: valkey.url,
      CONSOLE_PUBLIC_URL: CONSOLE,
      DINER_PUBLIC_URL: DINER,
    });
    deviceSecret = env.DEVICE_COOKIE_SECRET;
    app = await createApp(env, { mailer, auth: { rateLimit: false, codeRequestLimit: false } });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  describe('GET /v1/public/restaurants/{slug}', () => {
    it('answers a live restaurant with its profile from the published snapshot and its version', async () => {
      const client = await owner('slug');
      const { rid, slug } = await liveRestaurant(client);

      const res = await get(`/v1/public/restaurants/${slug}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=15');
      const body = res.json<PublicRestaurant>();
      expect(body.menuVersion).toBe(1);
      expect(body.restaurant).toMatchObject({
        id: rid,
        slug,
        name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
        defaultLocale: 'en',
        logo: null,
      });
      expect(Object.keys(body.restaurant).sort()).toEqual(
        ['defaultLocale', 'id', 'locales', 'logo', 'name', 'slug', 'theme', 'timezone'].sort(),
      );
      // No opening hours entered: no status rather than a wrong "closed".
      expect(body.openStatus).toBeNull();

      // The link is matched whatever its case.
      expect((await get(`/v1/public/restaurants/${slug.toUpperCase()}`)).statusCode).toBe(200);
    });

    it('refuses an unknown, malformed or unpublished link with a 404 nobody caches', async () => {
      const client = await owner('slug404');
      const draft = await client.post(
        '/v1/restaurants',
        { name: { en: 'Not yet' }, slug: nextSlug() },
        key(),
      );
      expect(draft.statusCode).toBe(201);
      const draftSlug = draft.json<{ slug: string }>().slug;
      for (const slug of ['no-such-place', 'x', 'bad%20slug', draftSlug]) {
        const res = await get(`/v1/public/restaurants/${slug}`);
        expect(res.statusCode, slug).toBe(404);
        expect(res.json(), slug).toMatchObject({ code: 'NOT_FOUND' });
        expect(res.headers['cache-control'], slug).toBe('no-store');
      }
    });

    it('works out the open status on the restaurant clock', async () => {
      const client = await owner('hours');
      const { rid, slug } = await liveRestaurant(client);
      // Open every day all day except one minute: open whenever the test runs, closing at 23:59.
      const openingHours = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day,
        open: '00:00',
        close: '23:59',
      }));
      const patched = await client.patch(base(rid), { openingHours }, key());
      expect(patched.statusCode, patched.body).toBe(200);
      // Hours are a setting: they reach diners at the next publish (ADR-037).
      expect(
        (await get(`/v1/public/restaurants/${slug}`)).json<PublicRestaurant>().openStatus,
      ).toBeNull();
      const again = await client.post(`${base(rid)}/menu/publish`, {}, key());
      expect(again.statusCode, again.body).toBe(200);
      const status = (await get(`/v1/public/restaurants/${slug}`)).json<PublicRestaurant>()
        .openStatus;
      // 23:59 itself is closed; anything else is open until 23:59.
      if (status?.isOpen)
        expect(status).toEqual({ isOpen: true, closesAt: '23:59', opensAt: null });
      else expect(status).toMatchObject({ isOpen: false, opensAt: { time: '00:00' } });
    });
  });

  describe('GET /v1/public/tables/{qrToken}', () => {
    it('answers an active table with its restaurant, label, area and the current version', async () => {
      const client = await owner('table');
      const { rid, slug, t12 } = await liveRestaurant(client);
      const res = await get(`/v1/public/tables/${t12.qrToken}`);
      expect(res.statusCode, res.body).toBe(200);
      // Who is at the table changes by the second (ADR-059).
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.json<PublicTable>();
      // A new restaurant starts with ordering off (ADR-066).
      expect(body.orderingMode).toBe('browse_only');
      expect(body.session).toBeNull();
      expect(body.table).toEqual({
        id: t12.id,
        label: '12',
        area: { en: 'Terrace', ar: 'التراس' },
      });
      expect(body.restaurant).toMatchObject({ id: rid, slug });
      expect(body.menuVersion).toBe(1);
      // No other table field (seats, token, position) is public.
      expect(Object.keys(body.table).sort()).toEqual(['area', 'id', 'label']);
    });

    it('answers 410 TABLE_INACTIVE for a table switched off, and 200 once it is back on', async () => {
      const client = await owner('inactive');
      const { rid, t12, t13 } = await liveRestaurant(client);
      const off = await get(`/v1/public/tables/${t13.qrToken}`);
      expect(off.statusCode).toBe(410);
      expect(off.json()).toMatchObject({ code: 'TABLE_INACTIVE' });
      expect(off.headers['cache-control']).toBe('no-store');
      expect(off.body).not.toContain(t13.id);

      const toggled = await client.patch(
        `${base(rid)}/tables/${t12.id}`,
        { isActive: false },
        key(),
      );
      expect(toggled.statusCode, toggled.body).toBe(200);
      expect((await get(`/v1/public/tables/${t12.qrToken}`)).statusCode).toBe(410);
      await client.patch(`${base(rid)}/tables/${t12.id}`, { isActive: true }, key());
      expect((await get(`/v1/public/tables/${t12.qrToken}`)).statusCode).toBe(200);
    });

    it('answers 404 TABLE_NOT_FOUND for a regenerated, deleted, unknown or malformed code', async () => {
      const client = await owner('regen');
      const { rid, t12, t13 } = await liveRestaurant(client);
      const regenerated = await client.post(
        `${base(rid)}/tables/${t12.id}/regenerate-qr`,
        {},
        key(),
      );
      expect(regenerated.statusCode, regenerated.body).toBe(200);
      const fresh = regenerated.json<DiningTableView>().qrToken;
      expect(fresh).not.toBe(t12.qrToken);
      expect((await get(`/v1/public/tables/${fresh}`)).statusCode).toBe(200);

      const removed = await client.delete(`${base(rid)}/tables/${t13.id}`, key());
      expect(removed.statusCode, removed.body).toBeLessThan(300);

      for (const token of [t12.qrToken, t13.qrToken, 'AAAAAAAAAAAA', 'short', '0OIl0OIl0OIl']) {
        const res = await get(`/v1/public/tables/${token}`);
        expect(res.statusCode, token).toBe(404);
        expect(res.json(), token).toMatchObject({ code: 'TABLE_NOT_FOUND' });
        expect(res.headers['cache-control'], token).toBe('no-store');
      }
    });

    it('answers 404 NOT_FOUND when the restaurant is not live, and leaves other restaurants alone', async () => {
      const client = await owner('suspended');
      const suspended = await liveRestaurant(client);
      const other = await liveRestaurant(client);
      await query(`update restaurants set status = 'suspended' where id = $1`, [suspended.rid]);

      const table = await get(`/v1/public/tables/${suspended.t12.qrToken}`);
      expect(table.statusCode).toBe(404);
      expect(table.json()).toMatchObject({ code: 'NOT_FOUND' });
      // Not live comes first: an inactive table of a suspended restaurant says the same.
      expect((await get(`/v1/public/tables/${suspended.t13.qrToken}`)).json()).toMatchObject({
        code: 'NOT_FOUND',
      });
      expect((await get(`/v1/public/restaurants/${suspended.slug}`)).statusCode).toBe(404);

      expect((await get(`/v1/public/restaurants/${other.slug}`)).statusCode).toBe(200);
      expect((await get(`/v1/public/tables/${other.t12.qrToken}`)).statusCode).toBe(200);
    });
  });

  describe('the cached pointer (ADR-049)', () => {
    it('is cached for 15 s, deleted by a publish, and a new publish reaches the next answer', async () => {
      const client = await owner('pointer');
      const { rid, slug, t12 } = await liveRestaurant(client);
      const pointerKey = menuCache.pointerKey(rid);
      expect(await redis.exists(pointerKey)).toBe(0);
      await get(`/v1/public/tables/${t12.qrToken}`);
      expect(JSON.parse((await redis.get(pointerKey)) ?? '{}')).toMatchObject({ version: 1 });
      const ttl = await redis.ttl(pointerKey);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(15);

      // A rename is a setting: diners keep the published name until the next publish.
      const renamed = await client.patch(base(rid), { name: { en: 'Beit Jeddo' } }, key());
      expect(renamed.statusCode, renamed.body).toBe(200);
      await redis.del(pointerKey);
      expect(
        (await get(`/v1/public/restaurants/${slug}`)).json<PublicRestaurant>().restaurant.name.en,
      ).toBe('Beit Tayta');
      expect(await redis.exists(pointerKey)).toBe(1);

      const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
      expect(published.statusCode, published.body).toBe(200);
      expect(await redis.exists(pointerKey)).toBe(0);
      const after = (await get(`/v1/public/restaurants/${slug}`)).json<PublicRestaurant>();
      expect(after.menuVersion).toBe(2);
      expect(after.restaurant.name.en).toBe('Beit Jeddo');
      // The version route agrees with the pointer.
      expect((await get(`/v1/public/menus/${rid}/versions/2`)).statusCode).toBe(200);
    });

    it('reads Postgres when the cached copy is unreadable', async () => {
      const client = await owner('garbage');
      const { rid, slug } = await liveRestaurant(client);
      await redis.set(menuCache.pointerKey(rid), '{"version":"nope"', 'EX', 15);
      const res = await get(`/v1/public/restaurants/${slug}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<PublicRestaurant>().menuVersion).toBe(1);
    });
  });

  describe('POST /v1/public/devices', () => {
    it('issues a signed, HttpOnly, year-long rm_dev cookie and records the device', async () => {
      const res = await device();
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const { deviceId } = res.json<{ deviceId: string }>();
      const cookie = cookieOf(res);
      expect(cookie).toBe(
        `rm_dev=${signDinerDevice(deviceId, deviceSecret)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`,
      );
      const rows = await query<{ id: string }>('select id from diner_devices where id = $1', [
        deviceId,
      ]);
      expect(rows).toHaveLength(1);
    });

    it('keeps the same device for a genuine cookie and starts a new one for a forged cookie', async () => {
      const first = await device();
      const { deviceId } = first.json<{ deviceId: string }>();
      const value = signDinerDevice(deviceId, deviceSecret);
      const [{ seen: before } = { seen: '' }] = await query<{ seen: string }>(
        'select last_seen_at::text as seen from diner_devices where id = $1',
        [deviceId],
      );

      const again = await device({ cookie: `other=1; rm_dev=${value}`, origin: DINER });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<{ deviceId: string }>().deviceId).toBe(deviceId);
      expect(cookieOf(again)).toContain(`rm_dev=${value};`);
      const [{ seen: after } = { seen: '' }] = await query<{ seen: string }>(
        'select last_seen_at::text as seen from diner_devices where id = $1',
        [deviceId],
      );
      expect(after >= before).toBe(true);

      // Someone else's ID with a made-up signature, and a signature from another key.
      const forged = [
        `${deviceId}.${'A'.repeat(43)}`,
        signDinerDevice(deviceId, 'another-secret-another-secret-0000'),
        deviceId,
      ];
      for (const fake of forged) {
        const res = await device({ cookie: `rm_dev=${fake}`, origin: DINER });
        expect(res.statusCode).toBe(200);
        expect(res.json<{ deviceId: string }>().deviceId).not.toBe(deviceId);
      }
    });

    it('gives one address at most 30 new devices a minute, and always renews a genuine cookie (security review of Phase 3, M1)', async () => {
      const wifi = randomIp();
      const first = await device({}, wifi);
      const kept = first.json<{ deviceId: string }>().deviceId;
      const answers = await Promise.all(Array.from({ length: 29 }, () => device({}, wifi)));
      expect(answers.map((res) => res.statusCode)).toEqual(Array(29).fill(200));
      const before = await query<{ n: string }>('select count(*)::text as n from diner_devices');

      const refused = await device({}, wifi);
      expect(refused.statusCode, refused.body).toBe(429);
      expect(refused.json()).toMatchObject({ code: 'RATE_LIMITED' });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(refused.headers['set-cookie']).toBeUndefined();
      // A forged cookie asks for a new device, so it counts like none.
      const forged = await device(
        { cookie: `rm_dev=${kept}.${'A'.repeat(43)}`, origin: DINER },
        wifi,
      );
      expect(forged.statusCode).toBe(429);
      const after = await query<{ n: string }>('select count(*)::text as n from diner_devices');
      expect(after).toEqual(before);

      // A phone that already has its cookie keeps it, and another address is unaffected.
      const cookie = `rm_dev=${signDinerDevice(kept, deviceSecret)}`;
      const renewed = await device({ cookie, origin: DINER }, wifi);
      expect(renewed.statusCode, renewed.body).toBe(200);
      expect(renewed.json<{ deviceId: string }>().deviceId).toBe(kept);
      expect((await device({}, randomIp())).statusCode).toBe(200);
    });

    it('refuses a cookie-carrying call without an allowed Origin (ADR-045)', async () => {
      const { deviceId } = (await device()).json<{ deviceId: string }>();
      const cookie = `rm_dev=${signDinerDevice(deviceId, deviceSecret)}`;
      expect((await device({ cookie })).statusCode).toBe(403);
      expect((await device({ cookie, origin: 'https://evil.example' })).statusCode).toBe(403);
      expect((await device({ cookie, origin: CONSOLE })).statusCode).toBe(200);
    });
  });

  describe('per-device limits (CLAUDE §3.7)', () => {
    it('counts a diner with a device cookie as the device, not the shared address', async () => {
      const client = await owner('limits');
      const { slug } = await liveRestaurant(client);
      const wifi = randomIp();
      const phone = (id: string) => ({ cookie: `rm_dev=${signDinerDevice(id, deviceSecret)}` });
      const busy = uuidv7();
      const url = `/v1/public/restaurants/${slug}`;

      for (let batch = 0; batch < 6; batch += 1) {
        const answers = await Promise.all(
          Array.from({ length: 50 }, () => get(url, phone(busy), wifi)),
        );
        expect(answers.every((res) => res.statusCode === 200)).toBe(true);
      }
      const limited = await get(url, phone(busy), wifi);
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toMatchObject({ code: 'RATE_LIMITED' });

      // Another phone on the same Wi-Fi, and a first visit without a cookie, are unaffected.
      expect((await get(url, phone(uuidv7()), wifi)).statusCode).toBe(200);
      expect((await get(url, {}, wifi)).statusCode).toBe(200);
      // A forged cookie counts by address, like no cookie.
      expect(
        (await get(url, { cookie: `rm_dev=${busy}.${'A'.repeat(43)}` }, wifi)).statusCode,
      ).toBe(200);
    });
  });
});
