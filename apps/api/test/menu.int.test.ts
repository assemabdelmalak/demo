import { type NestFastifyApplication } from '@nestjs/platform-fastify';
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
import { type MenuCategoryView, type MenuDraft, uuidv7 } from '@radd/shared';

import { createApp } from '../src/app.factory';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `menu-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

describe.skipIf(!runtime.ready)('menu categories and kitchen stations (P2-T03, ADR-038)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();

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

  async function restaurant(account: Owner, body: Record<string, unknown> = {}) {
    const slug = nextSlug();
    const res = await account.client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug, ...body },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  const base = (rid: string) => `/v1/restaurants/${rid}`;

  async function category(account: Owner, rid: string, body: Record<string, unknown>) {
    const res = await account.client.post(`${base(rid)}/categories`, body, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<MenuCategoryView>();
  }

  async function station(account: Owner, rid: string, name: Record<string, string>) {
    const res = await account.client.post(`${base(rid)}/kitchen-stations`, { name }, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  /** A dish written straight to the table, so these tests can place it and soft-delete it. */
  async function dish(
    account: Owner,
    rid: string,
    categoryId: string,
    position: number,
    extra: { stationId?: string; deleted?: boolean } = {},
  ) {
    const id = uuidv7();
    await query(
      `insert into menu_items
         (id, organization_id, restaurant_id, category_id, name, position, base_price_minor,
          kitchen_station_id, deleted_at)
       values ($1, $2, $3, $4, $5, $6, 500, $7, $8)`,
      [
        id,
        account.orgId,
        rid,
        categoryId,
        { en: `Dish ${String(position)}` },
        position,
        extra.stationId ?? null,
        extra.deleted ? new Date() : null,
      ],
    );
    return id;
  }

  const draft = async (account: Owner, rid: string) => {
    const res = await account.client.get(`${base(rid)}/menu`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<MenuDraft>();
  };

  const audits = (action: string, entityId: string) =>
    query<{ before: unknown; after: unknown; restaurant_id: string }>(
      `select before, after, restaurant_id from audit_logs
        where action = $1 and entity_id = $2 order by id`,
      [action, entityId],
    );

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
    app = await createApp(
      testEnv({
        DATABASE_URL: database.urls.runtime,
        DATABASE_URL_ADMIN: database.urls.admin,
        REDIS_URL: valkey.url,
        CONSOLE_PUBLIC_URL: CONSOLE,
      }),
      { mailer, auth: { rateLimit: false, codeRequestLimit: false } },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('starts empty and adds categories at the end, audited and replayable', async () => {
    const a = await owner('create');
    const rid = await restaurant(a);
    expect(await draft(a, rid)).toEqual({
      restaurantId: rid,
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
      baseCurrency: 'USD',
      categories: [],
      items: [],
      kitchenStations: [],
      modifierGroups: [],
    });

    const headers = key();
    const body = { name: { en: 'Mezze', ar: 'مازة' } };
    const first = await a.client.post(`${base(rid)}/categories`, body, headers);
    expect(first.statusCode, first.body).toBe(201);
    const mezze = first.json<MenuCategoryView>();
    expect(mezze).toMatchObject({
      restaurantId: rid,
      name: { en: 'Mezze', ar: 'مازة' },
      position: 0,
      isVisible: true,
      availabilitySchedule: null,
      kitchenStationId: null,
      itemCount: 0,
    });

    const replay = await a.client.post(`${base(rid)}/categories`, body, headers);
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(mezze);

    const grills = await category(a, rid, { name: { en: 'Grills' }, isVisible: false });
    expect(grills).toMatchObject({ position: 1, isVisible: false, name: { en: 'Grills' } });
    expect((await draft(a, rid)).categories.map((c) => c.id)).toEqual([mezze.id, grills.id]);

    const [audit, ...more] = await audits('menu.category.create', mezze.id);
    expect(more).toEqual([]);
    expect(audit).toMatchObject({ restaurant_id: rid, before: null, after: { id: mezze.id } });
  });

  it("requires the name in the restaurant's default language", async () => {
    const a = await owner('names');
    const rid = await restaurant(a, { defaultLocale: 'ar' });
    const missing = await a.client.post(
      `${base(rid)}/categories`,
      { name: { en: 'Mezze' } },
      key(),
    );
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ path: 'name.ar', message: "Required in the restaurant's default language" }],
    });

    const mezze = await category(a, rid, { name: { ar: 'مازة' } });
    const blanked = await a.client.patch(
      `${base(rid)}/categories/${mezze.id}`,
      { name: { ar: '   ', en: 'Mezze' } },
      key(),
    );
    expect(blanked.statusCode).toBe(400);
    expect(blanked.json()).toMatchObject({ errors: [{ path: 'name.ar' }] });
  });

  it('validates and tidies the availability schedule', async () => {
    const a = await owner('schedule');
    const rid = await restaurant(a);
    const breakfast = await category(a, rid, {
      name: { en: 'Breakfast' },
      availabilitySchedule: [{ days: [6, 0, 5], from: '07:00', to: '11:30' }],
    });
    expect(breakfast.availabilitySchedule).toEqual([
      { days: [0, 5, 6], from: '07:00', to: '11:30' },
    ]);

    // Overnight windows are allowed; empty, repeated or zero-length ones are not.
    const late = await a.client.patch(
      `${base(rid)}/categories/${breakfast.id}`,
      { availabilitySchedule: [{ days: [4], from: '22:00', to: '02:00' }] },
      key(),
    );
    expect(late.statusCode, late.body).toBe(200);
    for (const bad of [
      [{ days: [], from: '07:00', to: '11:00' }],
      [{ days: [1, 1], from: '07:00', to: '11:00' }],
      [{ days: [1], from: '07:00', to: '07:00' }],
      [{ days: [7], from: '07:00', to: '11:00' }],
      [{ days: [1], from: '7:00', to: '11:00' }],
      [],
    ]) {
      const res = await a.client.patch(
        `${base(rid)}/categories/${breakfast.id}`,
        { availabilitySchedule: bad },
        key(),
      );
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }

    const cleared = await a.client.patch(
      `${base(rid)}/categories/${breakfast.id}`,
      { availabilitySchedule: null },
      key(),
    );
    expect(cleared.json()).toMatchObject({ availabilitySchedule: null });
  });

  it('audits only what changed and treats an unchanged save as a no-op', async () => {
    const a = await owner('update');
    const rid = await restaurant(a);
    const mezze = await category(a, rid, { name: { en: 'Mezze' } });

    const res = await a.client.patch(
      `${base(rid)}/categories/${mezze.id}`,
      { name: { en: 'Mezze' }, isVisible: false },
      key(),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ name: { en: 'Mezze' }, isVisible: false });
    expect(await audits('menu.category.update', mezze.id)).toEqual([
      { restaurant_id: rid, before: { isVisible: true }, after: { isVisible: false } },
    ]);

    const same = await a.client.patch(
      `${base(rid)}/categories/${mezze.id}`,
      { isVisible: false },
      key(),
    );
    expect(same.statusCode).toBe(200);
    expect(await audits('menu.category.update', mezze.id)).toHaveLength(1);

    const empty = await a.client.patch(`${base(rid)}/categories/${mezze.id}`, {}, key());
    expect(empty.statusCode).toBe(400);
    const unknown = await a.client.patch(
      `${base(rid)}/categories/${uuidv7()}`,
      { isVisible: true },
      key(),
    );
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ code: 'NOT_FOUND', detail: 'Category not found' });
  });

  it('keeps a new order and refuses one made from an out-of-date list', async () => {
    const a = await owner('order');
    const rid = await restaurant(a);
    const one = await category(a, rid, { name: { en: 'One' } });
    const two = await category(a, rid, { name: { en: 'Two' } });
    const three = await category(a, rid, { name: { en: 'Three' } });

    const ids = [three.id, one.id, two.id];
    const res = await a.client.put(`${base(rid)}/categories/order`, { ids }, key());
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ items: MenuCategoryView[] }>().items.map((c) => [c.id, c.position])).toEqual([
      [three.id, 0],
      [one.id, 1],
      [two.id, 2],
    ]);
    expect((await draft(a, rid)).categories.map((c) => c.id)).toEqual(ids);
    expect(await audits('menu.category.reorder', rid)).toEqual([
      {
        restaurant_id: rid,
        before: { ids: [one.id, two.id, three.id] },
        after: { ids },
      },
    ]);

    // The same order again moves nothing and audits nothing.
    await a.client.put(`${base(rid)}/categories/order`, { ids }, key());
    expect(await audits('menu.category.reorder', rid)).toHaveLength(1);

    // Someone else added a category meanwhile, or one is missing, or one is not ours.
    const four = await category(a, rid, { name: { en: 'Four' } });
    for (const stale of [ids, [...ids, four.id].slice(1), [...ids, uuidv7()]]) {
      const refused = await a.client.put(`${base(rid)}/categories/order`, { ids: stale }, key());
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ code: 'ORDER_OUT_OF_DATE' });
    }
    const repeated = await a.client.put(
      `${base(rid)}/categories/order`,
      { ids: [three.id, three.id, one.id, two.id] },
      key(),
    );
    expect(repeated.statusCode).toBe(400);
  });

  it('refuses to delete a category with dishes unless they move, then moves them to the end', async () => {
    const a = await owner('delete');
    const rid = await restaurant(a);
    const mezze = await category(a, rid, { name: { en: 'Mezze' } });
    const salads = await category(a, rid, { name: { en: 'Salads' } });
    const empty = await category(a, rid, { name: { en: 'Empty' } });
    const tabbouleh = await dish(a, rid, salads.id, 0);
    const hummus = await dish(a, rid, mezze.id, 0);
    const moutabal = await dish(a, rid, mezze.id, 1);
    const gone = await dish(a, rid, mezze.id, 2, { deleted: true });

    expect((await draft(a, rid)).categories.map((c) => c.itemCount)).toEqual([2, 1, 0]);

    const emptyRes = await a.client.delete(`${base(rid)}/categories/${empty.id}`, key());
    expect(emptyRes.statusCode, emptyRes.body).toBe(204);
    expect(await audits('menu.category.delete', empty.id)).toMatchObject([
      { before: { id: empty.id }, after: null },
    ]);

    const blocked = await a.client.delete(`${base(rid)}/categories/${mezze.id}`, key());
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ code: 'CATEGORY_NOT_EMPTY', itemCount: 2 });

    for (const target of [mezze.id, empty.id, uuidv7()]) {
      const bad = await a.client.delete(
        `${base(rid)}/categories/${mezze.id}?moveItemsTo=${target}`,
        key(),
      );
      expect(bad.statusCode, target).toBe(400);
      expect(bad.json()).toMatchObject({ errors: [{ path: 'moveItemsTo' }] });
    }

    const moved = await a.client.delete(
      `${base(rid)}/categories/${mezze.id}?moveItemsTo=${salads.id}`,
      key(),
    );
    expect(moved.statusCode, moved.body).toBe(204);
    const rows = await query<{ id: string; category_id: string; position: number; v: number }>(
      `select id, category_id, position, content_version as v from menu_items
        where restaurant_id = $1 order by position, id`,
      [rid],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: tabbouleh, category_id: salads.id, position: 0, v: 1 },
        { id: hummus, category_id: salads.id, position: 1, v: 2 },
        { id: moutabal, category_id: salads.id, position: 2, v: 2 },
        // A deleted dish stays with its deleted category.
        { id: gone, category_id: mezze.id, position: 2, v: 1 },
      ]),
    );
    expect((await draft(a, rid)).categories).toMatchObject([{ id: salads.id, itemCount: 3 }]);
    expect(await audits('menu.category.delete', mezze.id)).toMatchObject([
      { after: { movedItemIds: [hummus, moutabal], moveItemsTo: salads.id } },
    ]);

    const again = await a.client.delete(`${base(rid)}/categories/${mezze.id}`, key());
    expect(again.statusCode).toBe(404);
  });

  it('manages kitchen stations and clears them from categories and dishes on delete', async () => {
    const a = await owner('stations');
    const rid = await restaurant(a);
    const grill = await station(a, rid, { en: 'Grill', ar: 'مشاوي' });
    const bar = await station(a, rid, { en: 'Bar' });
    const mains = await category(a, rid, { name: { en: 'Mains' }, kitchenStationId: grill });
    const kafta = await dish(a, rid, mains.id, 0, { stationId: grill });

    const list = await a.client.get(`${base(rid)}/kitchen-stations`);
    expect(list.json()).toEqual({
      items: [
        {
          id: grill,
          name: { en: 'Grill', ar: 'مشاوي' },
          position: 0,
          categoryCount: 1,
          itemCount: 1,
        },
        { id: bar, name: { en: 'Bar' }, position: 1, categoryCount: 0, itemCount: 0 },
      ],
    });

    const renamed = await a.client.patch(
      `${base(rid)}/kitchen-stations/${grill}`,
      { name: { en: 'Charcoal grill', ar: 'مشاوي' } },
      key(),
    );
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json()).toMatchObject({ name: { en: 'Charcoal grill' } });
    expect(await audits('menu.station.update', grill)).toMatchObject([
      { before: { name: { en: 'Grill' } }, after: { name: { en: 'Charcoal grill' } } },
    ]);
    const tooLong = await a.client.post(
      `${base(rid)}/kitchen-stations`,
      { name: { en: 'x'.repeat(41) } },
      key(),
    );
    expect(tooLong.statusCode).toBe(400);

    const deleted = await a.client.delete(`${base(rid)}/kitchen-stations/${grill}`, key());
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect(
      (await draft(a, rid)).categories.find((c) => c.id === mains.id)?.kitchenStationId,
    ).toBeNull();
    expect(await query('select kitchen_station_id from menu_items where id = $1', [kafta])).toEqual(
      [{ kitchen_station_id: null }],
    );
    expect((await draft(a, rid)).kitchenStations.map((s) => s.id)).toEqual([bar]);
    expect(await audits('menu.station.delete', grill)).toHaveLength(1);
    expect(
      (await a.client.delete(`${base(rid)}/kitchen-stations/${grill}`, key())).statusCode,
    ).toBe(404);
  });

  it("refuses another restaurant's station and every ID of another organisation", async () => {
    const a = await owner('tenant-a');
    const b = await owner('tenant-b');
    const ridA = await restaurant(a);
    const ridA2 = await restaurant(a);
    const ridB = await restaurant(b);
    const stationA2 = await station(a, ridA2, { en: 'Other kitchen' });
    const stationB = await station(b, ridB, { en: 'Their grill' });
    const categoryA = await category(a, ridA, { name: { en: 'Mezze' } });
    const categoryB = await category(b, ridB, { name: { en: 'Theirs' } });

    // Same organisation, other restaurant: a station is per restaurant.
    for (const kitchenStationId of [stationA2, stationB]) {
      const res = await a.client.patch(
        `${base(ridA)}/categories/${categoryA.id}`,
        { kitchenStationId },
        key(),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ errors: [{ path: 'kitchenStationId' }] });
    }

    // Another organisation's restaurant answers as if it did not exist.
    for (const [method, url] of [
      ['GET', `${base(ridB)}/menu`],
      ['GET', `${base(ridB)}/kitchen-stations`],
      ['PATCH', `${base(ridB)}/categories/${categoryB.id}`],
      ['DELETE', `${base(ridB)}/categories/${categoryB.id}`],
      ['DELETE', `${base(ridB)}/kitchen-stations/${stationB}`],
    ] as const) {
      const res =
        method === 'GET'
          ? await a.client.get(url)
          : method === 'PATCH'
            ? await a.client.patch(url, { isVisible: false }, key())
            : await a.client.delete(url, key());
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }

    // Their IDs under our own restaurant are not found either.
    const patched = await a.client.patch(
      `${base(ridA)}/categories/${categoryB.id}`,
      { isVisible: false },
      key(),
    );
    expect(patched.statusCode).toBe(404);
    const moved = await a.client.delete(
      `${base(ridA)}/categories/${categoryA.id}?moveItemsTo=${categoryB.id}`,
      key(),
    );
    // Empty, so the target is never used: the delete goes ahead.
    expect(moved.statusCode).toBe(204);
    expect(
      (await a.client.delete(`${base(ridA)}/kitchen-stations/${stationB}`, key())).statusCode,
    ).toBe(404);
    expect(
      await query('select is_visible, deleted_at from menu_categories where id = $1', [
        categoryB.id,
      ]),
    ).toEqual([{ is_visible: true, deleted_at: null }]);
  });

  it('requires an idempotency key on every change', async () => {
    const a = await owner('keys');
    const rid = await restaurant(a);
    const res = await a.client.post(`${base(rid)}/categories`, { name: { en: 'Mezze' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });
});
