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
  ALLERGEN_CODES,
  type DishAllergensView,
  type MenuDraftSummary,
  type MenuItemView,
  type MenuPreview,
  type MenuPreviewCreated,
  menuCache,
  type MenuSnapshot,
  menuSnapshotSchema,
  type MenuVersionList,
  type PublishMenuResult,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { DinerRevalidator } from '../src/menu/diner-revalidator';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `publish-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** Records what the API asked the diner to revalidate, and when. */
class RecordingRevalidator extends DinerRevalidator {
  readonly calls: string[][] = [];
  revalidate(tags: readonly string[]) {
    this.calls.push([...tags]);
    return Promise.resolve();
  }
}

describe.skipIf(!runtime.ready)('preview and publish (P2-T08, ADR-041)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let redis: Redis;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();
  const revalidator = new RecordingRevalidator();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });

  async function owner(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const created = await client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    return { client, orgId: created.json<{ id: string }>().id };
  }
  type Owner = Awaited<ReturnType<typeof owner>>;

  const base = (rid: string) => `/v1/restaurants/${rid}`;

  /** A restaurant with one category, and the dishes asked for. */
  async function restaurant(account: Owner, dishes: { en: string; price: number }[] = []) {
    const res = await account.client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    const cat = await account.client.post(
      `${base(rid)}/categories`,
      { name: { en: 'Mezze', ar: 'مازة' } },
      key(),
    );
    expect(cat.statusCode, cat.body).toBe(201);
    const categoryId = cat.json<{ id: string }>().id;
    const items: MenuItemView[] = [];
    for (const dish of dishes) {
      const item = await account.client.post(
        `${base(rid)}/items`,
        {
          categoryId,
          name: { en: dish.en },
          description: { en: `${dish.en}, the house way` },
          basePriceMinor: dish.price,
        },
        key(),
      );
      expect(item.statusCode, item.body).toBe(201);
      items.push(item.json<MenuItemView>());
    }
    return { rid, categoryId, items };
  }

  async function publish(account: Owner, rid: string, headers = key()) {
    const res = await account.client.post(`${base(rid)}/menu/publish`, {}, headers);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<PublishMenuResult>();
  }

  async function draft(account: Owner, rid: string) {
    const res = await account.client.get(`${base(rid)}/menu/draft`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<MenuDraftSummary>();
  }

  const publicVersion = (rid: string, version: number, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'GET',
      url: `/v1/public/menus/${rid}/versions/${String(version)}`,
      headers,
    });

  async function confirmAllergens(account: Owner, rid: string, itemId: string) {
    const statuses = Object.fromEntries(
      ALLERGEN_CODES.map((code) => [code, code === 'sesame' ? 'contains' : 'free']),
    );
    const set = await account.client.put(
      `${base(rid)}/items/${itemId}/allergens`,
      { statuses, notes: { sesame: { en: 'Tahini in the dressing' } } },
      key(),
    );
    expect(set.statusCode, set.body).toBe(200);
    const res = await account.client.post(
      `${base(rid)}/items/${itemId}/allergens/confirm`,
      { acknowledgement: true, basisHash: set.json<DishAllergensView>().basisHash },
      key(),
    );
    expect(res.statusCode, res.body).toBe(200);
  }

  const restaurantRow = async (rid: string) =>
    (
      await query<{ status: string; version: number | null }>(
        `select r.status, v.version from restaurants r
           left join menu_versions v on v.id = r.published_menu_version_id where r.id = $1`,
        [rid],
      )
    )[0];

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
    redis = new Redis(valkey.url);
    app = await createApp(
      testEnv({
        DATABASE_URL: database.urls.runtime,
        DATABASE_URL_ADMIN: database.urls.admin,
        REDIS_URL: valkey.url,
        CONSOLE_PUBLIC_URL: CONSOLE,
      }),
      {
        mailer,
        auth: { rateLimit: false, codeRequestLimit: false },
        dinerRevalidator: revalidator,
      },
    );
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

  it('refuses to publish an empty menu, and the restaurant stays a draft', async () => {
    const a = await owner('empty');
    const { rid } = await restaurant(a);
    const res = await a.client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'MENU_EMPTY' });
    expect(await restaurantRow(rid)).toEqual({ status: 'draft', version: null });
    expect((await publicVersion(rid, 1)).statusCode).toBe(404);
  });

  it('publishes v1: live restaurant, audit entry, event, cleared pointer and a revalidation', async () => {
    const a = await owner('first');
    const { rid, items } = await restaurant(a, [
      { en: 'Hummus', price: 500 },
      { en: 'Fattoush', price: 700 },
    ]);
    const [hummus, fattoush] = items;
    if (!hummus || !fattoush) throw new Error('no dishes');
    await confirmAllergens(a, rid, hummus.id);
    await redis.set(menuCache.pointerKey(rid), '0', 'EX', 15);
    revalidator.calls.length = 0;

    const before = await draft(a, rid);
    expect(before).toMatchObject({
      restaurantStatus: 'draft',
      current: null,
      unpublishedChanges: true,
    });
    expect(before.draft.diff.added.map((dish) => dish.id)).toEqual([hummus.id, fattoush.id]);
    expect(before.draft.stats).toEqual({
      items: 2,
      categories: 1,
      unconfirmedAllergenItems: 1,
      missingTranslations: 2,
    });

    const result = await publish(a, rid);
    expect(result).toMatchObject({
      version: { version: 1, current: true, snapshotHash: before.draft.snapshotHash },
      previousVersion: null,
      stats: before.draft.stats,
      diff: before.draft.diff,
    });
    expect(await restaurantRow(rid)).toEqual({ status: 'live', version: 1 });
    expect(await redis.get(menuCache.pointerKey(rid))).toBeNull();
    expect(revalidator.calls).toEqual([[menuCache.tag(rid)]]);

    const audit = await query<{
      action: string;
      entity_id: string;
      after: Record<string, unknown>;
    }>(
      `select action, entity_id, after from audit_logs where action = 'menu.publish' and restaurant_id = $1`,
      [rid],
    );
    expect(audit).toEqual([
      {
        action: 'menu.publish',
        entity_id: result.version.id,
        after: expect.objectContaining({ version: 1, previousVersion: null }) as unknown,
      },
    ]);
    const events = await query<{ type: string; room: string[]; payload: unknown }>(
      `select type, room, payload from outbox_events where organization_id = $1 and type = 'menu.published'`,
      [a.orgId],
    );
    expect(events).toEqual([
      {
        type: 'menu.published',
        room: [`restaurant:${rid}:public`, `restaurant:${rid}:staff`],
        payload: { version: 1 },
      },
    ]);

    const after = await draft(a, rid);
    expect(after).toMatchObject({ restaurantStatus: 'live', unpublishedChanges: false });
    expect(after.draft.diff).toEqual({ added: [], removed: [], priceChanges: [] });

    // Diners read it: immutable, with the hash as ETag, and only confirmed allergens.
    const res = await publicVersion(rid, 1);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers.etag).toBe(`"${result.version.snapshotHash}"`);
    const snapshot: MenuSnapshot = menuSnapshotSchema.parse(res.json());
    expect(snapshot.version).toBe(1);
    expect(snapshot.items[hummus.id]?.allergens).toMatchObject({
      statuses: expect.objectContaining({ sesame: 'contains', milk: 'free' }) as unknown,
      notes: { sesame: { en: 'Tahini in the dressing' } },
    });
    expect(snapshot.items[hummus.id]?.allergens.confirmedAt).not.toBeNull();
    expect(snapshot.items[fattoush.id]?.allergens).toEqual({
      confirmedAt: null,
      statuses: Object.fromEntries(ALLERGEN_CODES.map((code) => [code, 'unknown'])),
      notes: {},
    });
    const again = await publicVersion(rid, 1, {
      'if-none-match': `"${result.version.snapshotHash}"`,
    });
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
  });

  it('publishes a price change as v2; v1 then answers 410 with the current number, never stored', async () => {
    const a = await owner('second');
    const { rid, items } = await restaurant(a, [{ en: 'Hummus', price: 500 }]);
    const [hummus] = items;
    if (!hummus) throw new Error('no dish');
    const v1 = await publish(a, rid);
    const patched = await a.client.patch(
      `${base(rid)}/items/${hummus.id}`,
      { basePriceMinor: 650 },
      key(),
    );
    expect(patched.statusCode, patched.body).toBe(200);
    expect((await draft(a, rid)).unpublishedChanges).toBe(true);

    const v2 = await publish(a, rid);
    expect(v2.version.version).toBe(2);
    expect(v2.previousVersion).toBe(1);
    expect(v2.diff.priceChanges).toEqual([
      expect.objectContaining({ id: hummus.id, from: 500, to: 650, variantId: null }),
    ]);

    const gone = await publicVersion(rid, 1);
    expect(gone.statusCode).toBe(410);
    expect(gone.headers['cache-control']).toBe('no-store');
    expect(gone.json()).toMatchObject({ code: 'GONE', current: 2 });
    const missing = await publicVersion(rid, 3);
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    const current = await publicVersion(rid, 2);
    expect(menuSnapshotSchema.parse(current.json()).items[hummus.id]?.price).toBe(650);

    // The tenant still reads v1 as it was published.
    const [stored] = await query<{ hash: string; price: number }>(
      `select snapshot_hash as hash, (snapshot->'items'->$2->>'price')::int as price
         from menu_versions where id = $1`,
      [v1.version.id, hummus.id],
    );
    expect(stored).toEqual({ hash: v1.version.snapshotHash, price: 500 });

    const list = await a.client.get(`${base(rid)}/menu/versions?limit=1`);
    expect(list.statusCode, list.body).toBe(200);
    const page = list.json<MenuVersionList>();
    expect(page.items.map((v) => [v.version, v.current])).toEqual([[2, true]]);
    expect(page.nextCursor).toBe('2');
    const next = await a.client.get(`${base(rid)}/menu/versions?limit=1&cursor=2`);
    expect(next.json<MenuVersionList>()).toMatchObject({
      items: [{ version: 1, current: false }],
      nextCursor: null,
    });
  });

  it('replays a publish with the same Idempotency-Key, and turns two at once into the next two', async () => {
    const a = await owner('twice');
    const { rid } = await restaurant(a, [{ en: 'Hummus', price: 500 }]);
    const headers = key();
    const first = await publish(a, rid, headers);
    const replay = await publish(a, rid, headers);
    expect(replay).toEqual(first);
    expect(await restaurantRow(rid)).toEqual({ status: 'live', version: 1 });

    const both = await Promise.all([publish(a, rid), publish(a, rid)]);
    expect(both.map((r) => r.version.version).sort()).toEqual([2, 3]);
    expect(await restaurantRow(rid)).toEqual({ status: 'live', version: 3 });
  });

  it('never lifts a suspension, and diners see nothing of a suspended restaurant', async () => {
    const a = await owner('suspended');
    const { rid } = await restaurant(a, [{ en: 'Hummus', price: 500 }]);
    await publish(a, rid);
    await query(`update restaurants set status = 'suspended' where id = $1`, [rid]);
    expect((await publicVersion(rid, 1)).statusCode).toBe(404);
    const v2 = await publish(a, rid);
    expect(v2.version.version).toBe(2);
    expect(await restaurantRow(rid)).toEqual({ status: 'suspended', version: 2 });
    expect((await publicVersion(rid, 2)).statusCode).toBe(404);
  });

  it('keeps a preview of the draft for an hour behind a token, then answers PREVIEW_EXPIRED', async () => {
    const a = await owner('preview');
    const { rid, items } = await restaurant(a, [{ en: 'Hummus', price: 500 }]);
    const created = await a.client.post(`${base(rid)}/menu/previews`, {}, key());
    expect(created.statusCode, created.body).toBe(201);
    const { token, expiresAt } = created.json<MenuPreviewCreated>();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ttl = await redis.ttl(`menu-preview:${token}`);
    expect(ttl).toBeGreaterThan(3590);
    expect(ttl).toBeLessThanOrEqual(3600);

    const res = await app.inject({ method: 'GET', url: `/v1/public/menu-previews/${token}` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers).toMatchObject({
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
    });
    const preview = res.json<MenuPreview>();
    expect(preview.expiresAt).toBe(expiresAt);
    expect(Object.keys(preview.snapshot.items)).toEqual([items[0]?.id]);
    // A preview publishes nothing.
    expect(await restaurantRow(rid)).toEqual({ status: 'draft', version: null });

    await redis.del(`menu-preview:${token}`);
    const expired = await app.inject({ method: 'GET', url: `/v1/public/menu-previews/${token}` });
    expect(expired.statusCode).toBe(404);
    expect(expired.headers['cache-control']).toBe('no-store');
    expect(expired.json()).toMatchObject({ code: 'PREVIEW_EXPIRED' });
    const malformed = await app.inject({ method: 'GET', url: '/v1/public/menu-previews/short' });
    expect(malformed.statusCode).toBe(400);
  });

  it('validates the public version path', async () => {
    for (const url of [
      '/v1/public/menus/not-a-uuid/versions/1',
      `/v1/public/menus/${uuidv7()}/versions/0`,
      `/v1/public/menus/${uuidv7()}/versions/v1`,
    ]) {
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(400);
    }
    const unknown = await app.inject({
      method: 'GET',
      url: `/v1/public/menus/${uuidv7()}/versions/1`,
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.headers['cache-control']).toBe('no-store');
  });
});
