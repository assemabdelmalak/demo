import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';
import { decode } from 'notepack.io';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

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
  availabilityCache,
  localWeekTime,
  type MemberRole,
  type MenuItemView,
  type ModifierGroupView,
  type PublicAvailability,
  type RealtimeEnvelope,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { VALKEY } from '../src/valkey/valkey.module';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `avail-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

interface Emitted {
  namespace: string;
  rooms: string[];
  envelope: RealtimeEnvelope;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (minute: number) => {
  const wrapped = ((minute % 1_440) + 1_440) % 1_440;
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
};

describe.skipIf(!runtime.ready)('live availability (P2-T09, ADR-042)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let redis: Redis;
  let subscriber: Redis;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();
  const emitted: Emitted[] = [];

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });
  const base = (rid: string) => `/v1/restaurants/${rid}`;

  async function signUp(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const [row] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
    if (!row) throw new Error('no user row');
    return { client, userId: row.id };
  }

  async function owner(label: string) {
    const account = await signUp(label);
    const created = await account.client.post(
      '/v1/organizations',
      { name: `${label} House` },
      key(),
    );
    expect(created.statusCode, created.body).toBe(201);
    return { ...account, orgId: created.json<{ id: string }>().id };
  }
  type Owner = Awaited<ReturnType<typeof owner>>;

  /** Another member of the owner's organisation, with that organisation active. */
  async function member(o: Owner, role: MemberRole) {
    const account = await signUp(`${o.orgId.slice(-4)}-${role}`);
    await query('insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)', [
      uuidv7(),
      account.userId,
      o.orgId,
      role,
    ]);
    const res = await account.client.post('/v1/auth/organization/set-active', {
      organizationId: o.orgId,
    });
    expect(res.statusCode).toBe(200);
    return account;
  }

  /**
   * A published restaurant: Mezze (hummus, fattoush) and a Breakfast category whose only window
   * is closed now, and a group of options (halloumi, chicken) on the hummus.
   */
  async function liveRestaurant(o: Owner) {
    const res = await o.client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    const category = async (name: string, availabilitySchedule: unknown = null) => {
      const cat = await o.client.post(
        `${base(rid)}/categories`,
        { name: { en: name }, availabilitySchedule },
        key(),
      );
      expect(cat.statusCode, cat.body).toBe(201);
      return cat.json<{ id: string }>().id;
    };
    const dish = async (categoryId: string, name: string, extra: Record<string, unknown> = {}) => {
      const item = await o.client.post(
        `${base(rid)}/items`,
        { categoryId, name: { en: name }, basePriceMinor: 650, ...extra },
        key(),
      );
      expect(item.statusCode, item.body).toBe(201);
      return item.json<MenuItemView>();
    };
    // Every day, starting two hours from now on Beirut's clock: closed whenever the test runs.
    const { minute } = localWeekTime(new Date(), 'Asia/Beirut');
    const later = [
      { days: [0, 1, 2, 3, 4, 5, 6], from: clock(minute + 120), to: clock(minute + 180) },
    ];
    const mezze = await category('Mezze');
    const breakfast = await category('Breakfast', later);
    const group = await o.client.post(
      `${base(rid)}/modifier-groups`,
      {
        name: { en: 'Add protein' },
        options: ['Halloumi', 'Chicken'].map((name) => ({
          name: { en: name },
          priceDeltaMinor: 250,
          isDefault: false,
          isAvailable: true,
          addsAllergens: [],
        })),
      },
      key(),
    );
    expect(group.statusCode, group.body).toBe(201);
    const groupView = group.json<ModifierGroupView>();
    const hummus = await dish(mezze, 'Hummus', { modifierGroupIds: [groupView.id] });
    const fattoush = await dish(mezze, 'Fattoush');
    const foul = await dish(breakfast, 'Foul', { availabilitySchedule: later });
    const published = await o.client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const [halloumi, chicken] = groupView.options;
    if (!halloumi || !chicken) throw new Error('no options');
    return { rid, mezze, breakfast, group: groupView, hummus, fattoush, foul, halloumi, chicken };
  }

  const availability = (rid: string) =>
    app.inject({ method: 'GET', url: `/v1/public/restaurants/${rid}/availability` });
  async function answer(rid: string): Promise<PublicAvailability> {
    const res = await availability(rid);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<PublicAvailability>();
  }

  const audits = (action: string, entityId: string) =>
    query<{ before: unknown; after: unknown; actor: string }>(
      `select before, after, actor_id::text as actor from audit_logs
        where action = $1 and entity_id = $2 order by id`,
      [action, entityId],
    );

  /** The availability events for `rid` that reached the Socket.IO adapter's channel so far. */
  async function events(rid: string, count: number) {
    const mine = () =>
      emitted.filter(
        (message) =>
          message.envelope.type === 'menu.availability_changed' &&
          message.envelope.aggregate.id === rid,
      );
    for (let tries = 0; mine().length < count && tries < 200; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return mine();
  }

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
      { mailer, auth: { rateLimit: false, codeRequestLimit: false } },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    // What a Socket.IO server on the Redis adapter receives (the gateway itself is P4-T03): the
    // emitter publishes MessagePack packets on `socket.io#<namespace>#`.
    subscriber = new Redis(valkey.url);
    subscriber.on('pmessageBuffer', (_pattern: Buffer, _channel: Buffer, message: Buffer) => {
      const [, packet, options] = decode(message) as [
        string,
        { data: [string, RealtimeEnvelope]; nsp: string },
        { rooms: string[] },
      ];
      emitted.push({ namespace: packet.nsp, rooms: options.rooms, envelope: packet.data[1] });
    });
    await subscriber.psubscribe('socket.io#*');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await subscriber.quit();
    await app.close();
    redis.disconnect();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('answers what diners cannot order now, cached for 10 seconds', async () => {
    const o = await owner('answer');
    const r = await liveRestaurant(o);
    const res = await availability(r.rid);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=10');
    const body = res.json<PublicAvailability>();
    expect(body).toEqual({
      version: 1,
      unavailableItemIds: [],
      unavailableOptionIds: [],
      closedCategoryIds: [r.breakfast],
      closedItemIds: [r.foul.id],
      lbpRate: 89_500,
      at: expect.any(String) as string,
    });
    expect(Math.abs(Date.parse(body.at) - Date.now())).toBeLessThan(5_000);
  });

  it('answers 404 no-store for a restaurant that is not live, or not one at all', async () => {
    const o = await owner('draft');
    const created = await o.client.post(
      '/v1/restaurants',
      { name: { en: 'Draft' }, slug: nextSlug() },
      key(),
    );
    const rid = created.json<{ id: string }>().id;
    for (const id of [rid, uuidv7()]) {
      const res = await availability(id);
      expect(res.statusCode).toBe(404);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect((await availability('not-a-uuid')).statusCode).toBe(400);
  });

  it('86s a dish at once: database, audit, event and the public answer, no new version', async () => {
    const o = await owner('dish');
    const r = await liveRestaurant(o);
    expect((await answer(r.rid)).unavailableItemIds).toEqual([]);

    const off = await o.client.patch(
      `${base(r.rid)}/items/${r.hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json<MenuItemView>().isAvailable).toBe(false);
    // The cached copy was retired by the change, so the very next read sees it.
    expect(await answer(r.rid)).toMatchObject({ version: 1, unavailableItemIds: [r.hummus.id] });
    expect(await audits('menu.item.availability', r.hummus.id)).toEqual([
      { before: { isAvailable: true }, after: { isAvailable: false }, actor: o.userId },
    ]);

    const [toDiners, toStaff] = await events(r.rid, 2);
    expect(toDiners).toMatchObject({
      namespace: '/diner',
      rooms: [`restaurant:${r.rid}:public`],
      envelope: {
        type: 'menu.availability_changed',
        aggregate: { type: 'restaurant', id: r.rid },
        payload: { itemIds: [r.hummus.id], optionIds: [], available: false },
      },
    });
    expect(toStaff).toMatchObject({
      namespace: '/staff',
      rooms: [`restaurant:${r.rid}:staff`],
      envelope: { eventId: toDiners?.envelope.eventId },
    });

    // Switching it to the state it has changes nothing and sends nothing.
    const again = await o.client.patch(
      `${base(r.rid)}/items/${r.hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(again.statusCode).toBe(200);
    expect(await audits('menu.item.availability', r.hummus.id)).toHaveLength(1);

    const on = await o.client.patch(
      `${base(r.rid)}/items/${r.hummus.id}/availability`,
      { isAvailable: true },
      key(),
    );
    expect(on.statusCode).toBe(200);
    expect((await answer(r.rid)).unavailableItemIds).toEqual([]);
    const all = await events(r.rid, 4);
    expect(all).toHaveLength(4);
    expect(all[2]?.envelope.payload).toEqual({
      itemIds: [r.hummus.id],
      optionIds: [],
      available: true,
    });
    // Availability is not menu content: there is nothing to publish.
    const publish = await o.client.post(`${base(r.rid)}/menu/publish`, {}, key());
    expect(publish.json()).toMatchObject({ code: 'NOTHING_TO_PUBLISH' });
  });

  it('86s options alone or in a group save, and dishes in bulk', async () => {
    const o = await owner('option');
    const r = await liveRestaurant(o);
    const off = await o.client.patch(
      `${base(r.rid)}/modifier-options/${r.halloumi.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(off.statusCode, off.body).toBe(200);
    const view = off.json<ModifierGroupView>();
    expect(view.options.map((option) => option.isAvailable)).toEqual([false, true]);
    expect((await answer(r.rid)).unavailableOptionIds).toEqual([r.halloumi.id]);
    expect(await audits('menu.modifier_option.availability', r.halloumi.id)).toEqual([
      { before: { isAvailable: true }, after: { isAvailable: false }, actor: o.userId },
    ]);
    expect((await events(r.rid, 2))[0]?.envelope.payload).toEqual({
      itemIds: [],
      optionIds: [r.halloumi.id],
      available: false,
    });

    // A group save that switches halloumi back on and chicken off sends one event each way.
    const saved = await o.client.patch(
      `${base(r.rid)}/modifier-groups/${r.group.id}`,
      {
        options: view.options.map((option) => ({
          id: option.id,
          name: option.name,
          priceDeltaMinor: option.priceDeltaMinor,
          isDefault: option.isDefault,
          isAvailable: option.id !== r.chicken.id,
          addsAllergens: option.addsAllergens,
        })),
      },
      key(),
    );
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await answer(r.rid)).unavailableOptionIds).toEqual([r.chicken.id]);
    const payloads = (await events(r.rid, 6))
      .filter((message) => message.namespace === '/diner')
      .map((message) => message.envelope.payload);
    expect(payloads).toEqual([
      { itemIds: [], optionIds: [r.halloumi.id], available: false },
      { itemIds: [], optionIds: [r.chicken.id], available: false },
      { itemIds: [], optionIds: [r.halloumi.id], available: true },
    ]);

    const bulk = await o.client.post(
      `${base(r.rid)}/items/bulk`,
      { ids: [r.hummus.id, r.fattoush.id], action: '86' },
      key(),
    );
    expect(bulk.statusCode, bulk.body).toBe(200);
    expect((await answer(r.rid)).unavailableItemIds).toEqual([r.hummus.id, r.fattoush.id]);
    const last = (await events(r.rid, 8)).at(-2);
    expect(last?.envelope.payload).toEqual({
      itemIds: [r.hummus.id, r.fattoush.id],
      optionIds: [],
      available: false,
    });
  });

  it('never names a dish the published version does not show', async () => {
    const o = await owner('unpublished');
    const r = await liveRestaurant(o);
    const added = await o.client.post(
      `${base(r.rid)}/items`,
      { categoryId: r.mezze, name: { en: 'Moutabal' }, basePriceMinor: 600 },
      key(),
    );
    const moutabal = added.json<MenuItemView>();
    await o.client.patch(
      `${base(r.rid)}/items/${moutabal.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect((await answer(r.rid)).unavailableItemIds).toEqual([]);
    // Once published, it is named, and the answer moves to version 2.
    const published = await o.client.post(`${base(r.rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    expect(await answer(r.rid)).toMatchObject({
      version: 2,
      unavailableItemIds: [moutabal.id],
    });
  });

  it('lets staff 86 dishes and options, and not the kitchen', async () => {
    const o = await owner('roles');
    const r = await liveRestaurant(o);
    const staff = await member(o, 'staff');
    const kitchen = await member(o, 'kitchen');
    const dishUrl = `${base(r.rid)}/items/${r.fattoush.id}/availability`;
    const optionUrl = `${base(r.rid)}/modifier-options/${r.chicken.id}/availability`;

    for (const url of [dishUrl, optionUrl]) {
      const refused = await kitchen.client.patch(url, { isAvailable: false }, key());
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(await answer(r.rid)).toMatchObject({ unavailableItemIds: [], unavailableOptionIds: [] });

    expect((await staff.client.patch(dishUrl, { isAvailable: false }, key())).statusCode).toBe(200);
    expect((await staff.client.patch(optionUrl, { isAvailable: false }, key())).statusCode).toBe(
      200,
    );
    expect(await answer(r.rid)).toMatchObject({
      unavailableItemIds: [r.fattoush.id],
      unavailableOptionIds: [r.chicken.id],
    });
    expect(await audits('menu.item.availability', r.fattoush.id)).toEqual([
      { before: { isAvailable: true }, after: { isAvailable: false }, actor: staff.userId },
    ]);
    // Staff still cannot edit the dish itself.
    const edit = await staff.client.patch(
      `${base(r.rid)}/items/${r.fattoush.id}`,
      { basePriceMinor: 1 },
      key(),
    );
    expect(edit.statusCode).toBe(403);
    // Another organisation's option is not found.
    const other = await owner('other');
    const refused = await other.client.patch(optionUrl, { isAvailable: true }, key());
    expect(refused.statusCode).toBe(404);
  });

  it('rebuilds the Valkey copy from Postgres after it is lost, and never trusts a stale one', async () => {
    const o = await owner('rebuild');
    const r = await liveRestaurant(o);
    await o.client.patch(
      `${base(r.rid)}/items/${r.hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect((await answer(r.rid)).unavailableItemIds).toEqual([r.hummus.id]);
    const copyKey = availabilityCache.copyKey(r.rid);
    const genKey = availabilityCache.generationKey(r.rid);
    const ttl = await redis.ttl(copyKey);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(15);

    // Lost entirely (Valkey restarted): rebuilt from Postgres on the next read.
    await redis.del(copyKey, genKey);
    expect((await answer(r.rid)).unavailableItemIds).toEqual([r.hummus.id]);
    expect(await redis.exists(copyKey)).toBe(1);

    // A copy left behind by a read that raced a change carries an older generation: ignored.
    const stored = JSON.parse((await redis.get(copyKey)) ?? '{}') as {
      generation: string;
      source: { unavailableItemIds: string[] };
    };
    await redis.incr(genKey);
    await redis.set(
      copyKey,
      JSON.stringify({ ...stored, source: { ...stored.source, unavailableItemIds: [] } }),
      'EX',
      15,
    );
    expect((await answer(r.rid)).unavailableItemIds).toEqual([r.hummus.id]);

    // A copy of the current generation is used as it is: Postgres is not read.
    const current = JSON.parse((await redis.get(copyKey)) ?? '{}') as typeof stored;
    expect(current.generation).toBe(await redis.get(genKey));
  });

  it('reads Postgres when Valkey cannot be read', async () => {
    const o = await owner('down');
    const r = await liveRestaurant(o);
    const valkeyClient = app.get<Redis>(VALKEY);
    vi.spyOn(valkeyClient, 'mget').mockRejectedValue(new Error('Connection is closed.'));
    await o.client.patch(
      `${base(r.rid)}/items/${r.fattoush.id}/availability`,
      { isAvailable: false },
      key(),
    );
    const set = vi.spyOn(valkeyClient, 'set');
    expect((await answer(r.rid)).unavailableItemIds).toEqual([r.fattoush.id]);
    // Nothing is cached from a read that could not see the generation.
    expect(set).not.toHaveBeenCalled();
    expect(await redis.exists(availabilityCache.copyKey(r.rid))).toBe(0);
  });

  it('carries a new exchange rate at once', async () => {
    const o = await owner('rate');
    const r = await liveRestaurant(o);
    expect((await answer(r.rid)).lbpRate).toBe(89_500);
    const res = await o.client.put(`${base(r.rid)}/exchange-rate`, { lbpRate: 90_000 }, key());
    expect(res.statusCode, res.body).toBe(200);
    expect((await answer(r.rid)).lbpRate).toBe(90_000);
  });
});
