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
  type JoinTableResult,
  type MenuItemView,
  type ModifierGroupView,
  type SessionItemRemovedResult,
  type SessionItemResult,
  type SessionState,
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
  return `items-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

/** Today's day of the week (0 = Sunday) on the restaurant's clock (Beirut by default). */
const beirutDay = () => {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Beirut', weekday: 'short' })
    .format(new Date())
    .slice(0, 3);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(day);
};

describe.skipIf(!runtime.ready)('draft items at a table (P4-T05.a, ADR-062)', () => {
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

  /**
   * A published menu with a kitchen station, a salad with a required dressing, optional extras
   * and a removable onion, a grill with two sizes, and a breakfast dish closed today; one table,
   * Rami (host) and Lina at it.
   */
  async function table(label: string) {
    const client = await owner(label);
    const res = await client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    const on = await client.patch(
      base(rid),
      { orderingMode: 'diner_with_approval', groupOrderingEnabled: true },
      key(),
    );
    expect(on.statusCode, on.body).toBe(200);

    const made = async <T>(url: string, body: Record<string, unknown>) => {
      const r = await client.post(`${base(rid)}/${url}`, body, key());
      expect(r.statusCode, r.body).toBe(201);
      return r.json<T>();
    };
    const grill = await made<{ id: string }>('kitchen-stations', { name: { en: 'Grill' } });
    const dressing = await made<ModifierGroupView>('modifier-groups', {
      name: { en: 'Dressing' },
      minSelect: 1,
      maxSelect: 1,
      options: [
        {
          name: { en: 'Lemon' },
          priceDeltaMinor: 0,
          isDefault: true,
          isAvailable: true,
          addsAllergens: [],
        },
        {
          name: { en: 'Pomegranate' },
          priceDeltaMinor: 50,
          isDefault: false,
          isAvailable: true,
          addsAllergens: [],
        },
      ],
    });
    const extras = await made<ModifierGroupView>('modifier-groups', {
      name: { en: 'Extras' },
      minSelect: 0,
      maxSelect: 2,
      options: [
        {
          name: { en: 'Feta' },
          priceDeltaMinor: 150,
          isDefault: false,
          isAvailable: true,
          addsAllergens: [],
        },
        {
          name: { en: 'Halloumi' },
          priceDeltaMinor: 200,
          isDefault: false,
          isAvailable: true,
          addsAllergens: [],
        },
      ],
    });
    const mezze = await made<{ id: string }>('categories', { name: { en: 'Mezze' } });
    const fattoush = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Fattoush', ar: 'فتوش' },
      basePriceMinor: 600,
      kitchenStationId: grill.id,
      ingredients: [
        { name: { en: 'Onion' }, isKey: false, isRemovable: true },
        { name: { en: 'Bread' }, isKey: true, isRemovable: false },
      ],
      modifierGroupIds: [dressing.id, extras.id],
    });
    const mixedGrill = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Mixed grill' },
      variants: [
        { name: { en: 'Small' }, priceMinor: 1200, isDefault: false },
        { name: { en: 'Large' }, priceMinor: 1900, isDefault: true },
      ],
    });
    const breakfast = await made<{ id: string }>('categories', {
      name: { en: 'Breakfast' },
      availabilitySchedule: [{ days: [(beirutDay() + 3) % 7], from: '07:00', to: '11:30' }],
    });
    const manakish = await made<MenuItemView>('items', {
      categoryId: breakfast.id,
      name: { en: 'Manakish' },
      basePriceMinor: 300,
    });
    const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const t5 = await made<DiningTableView>('tables', { label: '5' });

    const rami = await phone();
    const lina = await phone();
    const first = await join(rami, t5.qrToken, 'Rami');
    expect(first.statusCode, first.body).toBe(201);
    const second = await join(lina, t5.qrToken, 'Lina');
    expect(second.statusCode, second.body).toBe(201);
    const sessionId = first.json<JoinTableResult>().session.id;

    const option = (group: ModifierGroupView, name: string) => {
      const found = group.options.find((o) => o.name.en === name);
      if (!found) throw new Error(`no option ${name}`);
      return found.id;
    };
    const ingredient = (name: string) => {
      const found = fattoush.ingredients.find((i) => i.name.en === name);
      if (!found) throw new Error(`no ingredient ${name}`);
      return found.id;
    };
    const variant = (name: string) => {
      const found = mixedGrill.variants.find((v) => v.name.en === name);
      if (!found) throw new Error(`no size ${name}`);
      return found.id;
    };
    return {
      client,
      rid,
      sessionId,
      rami,
      lina,
      grill,
      fattoush,
      mixedGrill,
      manakish,
      lemon: option(dressing, 'Lemon'),
      pomegranate: option(dressing, 'Pomegranate'),
      feta: option(extras, 'Feta'),
      halloumi: option(extras, 'Halloumi'),
      onion: ingredient('Onion'),
      bread: ingredient('Bread'),
      small: variant('Small'),
      large: variant('Large'),
    };
  }

  async function phone(): Promise<Phone> {
    const ip = randomIp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/public/devices',
      headers: { origin: DINER },
      remoteAddress: ip,
    });
    expect(res.statusCode, res.body).toBe(200);
    const { deviceId } = res.json<{ deviceId: string }>();
    return { deviceId, cookie: `rm_dev=${signDinerDevice(deviceId, deviceSecret)}`, ip };
  }

  async function join(who: Phone, qrToken: string, displayName: string) {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/public/tables/${qrToken}/join`,
      headers: { origin: DINER, cookie: who.cookie, 'content-type': 'application/json' },
      payload: { displayName, locale: 'en' },
      remoteAddress: who.ip,
    });
    if (res.statusCode < 300) {
      const body = res.json<JoinTableResult>();
      who.token = body.token;
      who.participantId = body.participant.id;
    }
    return res;
  }

  const call = (
    who: Phone,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: Record<string, unknown>,
    idempotencyKey = uuidv7(),
  ) =>
    app.inject({
      method,
      url,
      headers: {
        origin: DINER,
        cookie: who.token ? `${who.cookie}; rm_pt=${who.token}` : who.cookie,
        ...(method === 'GET' ? {} : { 'idempotency-key': idempotencyKey }),
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { payload } : {}),
      remoteAddress: who.ip,
    });

  const items = (sid: string) => `/v1/public/sessions/${sid}/items`;

  const events = (sessionId: string) =>
    query<{ type: string; room: string[]; payload: Record<string, unknown> }>(
      'select type, room, payload from outbox_events where aggregate_id = $1 order by id',
      [sessionId],
    );

  const version = async (sessionId: string) =>
    (
      await query<{ version: number }>('select version from table_sessions where id = $1', [
        sessionId,
      ])
    )[0]?.version;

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

  it('adds a line the server prices, keeps its names and station, and tells the table once', async () => {
    const t = await table('add');
    const before = await version(t.sessionId);
    const res = await call(t.rami, 'POST', items(t.sessionId), {
      menuItemId: t.fattoush.id,
      quantity: 2,
      // Out of menu order on purpose: the line keeps the menu's order.
      optionIds: [t.feta, t.pomegranate],
      removedIngredientIds: [t.onion],
      note: '  extra crispy please  ',
      // A phone's own idea of the price is not part of the body at all.
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const { session, item } = res.json<SessionItemResult>();
    expect(item).toMatchObject({
      participantId: t.rami.participantId,
      menuItemId: t.fattoush.id,
      variantId: null,
      variantName: null,
      quantity: 2,
      optionIds: [t.pomegranate, t.feta],
      removedIngredientIds: [t.onion],
      note: 'extra crispy please',
      unitPriceMinor: 600,
      optionsPriceMinor: 200,
      lineTotalMinor: 1600,
      name: { en: 'Fattoush', ar: 'فتوش' },
      removedIngredients: [{ ingredientId: t.onion, name: { en: 'Onion' } }],
      status: 'draft',
      roundId: null,
      shares: [],
      flags: [],
      priceChangedFromMinor: null,
      rejectionReason: null,
      voidedReason: null,
    });
    expect(item.optionsSnapshot.map((o) => [o.name.en, o.priceDeltaMinor])).toEqual([
      ['Pomegranate', 50],
      ['Feta', 150],
    ]);
    expect(session.version).toBe((before ?? 0) + 1);

    const [row] = await query<{ station: string | null; name: Record<string, string> | null }>(
      `select kitchen_station_id as station, kitchen_station_name_snapshot as name
         from session_items where id = $1`,
      [item.id],
    );
    expect(row).toEqual({ station: t.grill.id, name: { en: 'Grill' } });

    const sent = (await events(t.sessionId)).filter((e) => e.type === 'item.upserted');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.room).toEqual([`session:${t.sessionId}`, `restaurant:${t.rid}:staff`]);
    expect(sent[0]?.payload).toMatchObject({
      sessionVersion: session.version,
      item: { id: item.id },
    });

    // Lina sees Rami's line in the table's state.
    const state = await call(t.lina, 'GET', `/v1/public/sessions/${t.sessionId}/state`);
    expect(state.statusCode, state.body).toBe(200);
    expect(state.json<SessionState>().items).toEqual([item]);

    // The audit trail has the line, but not the words of the note.
    const [audit] = await query<{ after: Record<string, unknown> }>(
      `select after from audit_logs where action = 'session_item.add' and entity_id = $1`,
      [item.id],
    );
    expect(audit?.after).toMatchObject({ hasNote: true, quantity: 2 });
    expect(JSON.stringify(audit)).not.toContain('crispy');
  });

  it('makes one line from a twice-sent add, even once the key’s record is gone (E12)', async () => {
    const t = await table('twice');
    const body = { menuItemId: t.fattoush.id, quantity: 1, optionIds: [t.lemon] };
    const sameKey = uuidv7();
    const first = await call(t.rami, 'POST', items(t.sessionId), body, sameKey);
    expect(first.statusCode, first.body).toBe(201);
    const again = await call(t.rami, 'POST', items(t.sessionId), body, sameKey);
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json<SessionItemResult>().item.id).toBe(first.json<SessionItemResult>().item.id);

    // The idempotency record expires after a day; the line itself remembers the key.
    const stored = await redis.keys(`idem:*${sameKey}`);
    expect(stored.length).toBeGreaterThan(0);
    await redis.del(...stored);
    const late = await call(t.rami, 'POST', items(t.sessionId), body, sameKey);
    expect(late.statusCode, late.body).toBe(201);
    expect(late.json<SessionItemResult>().item.id).toBe(first.json<SessionItemResult>().item.id);

    const lines = await query('select id from session_items where session_id = $1', [t.sessionId]);
    expect(lines).toHaveLength(1);
    expect((await events(t.sessionId)).filter((e) => e.type === 'item.upserted')).toHaveLength(1);

    // Lina's phone may use the same key: it is a different person's line.
    const lina = await call(t.lina, 'POST', items(t.sessionId), body, sameKey);
    expect(lina.statusCode, lina.body).toBe(201);
    expect(lina.json<SessionItemResult>().item.id).not.toBe(
      first.json<SessionItemResult>().item.id,
    );
  });

  it('refuses a line that breaks the menu’s rules, with the rule’s code', async () => {
    const t = await table('rules');
    const add = (body: Record<string, unknown>) =>
      call(t.rami, 'POST', items(t.sessionId), { quantity: 1, ...body });
    const expectCode = (res: Awaited<ReturnType<typeof add>>, status: number, code: string) => {
      expect(res.statusCode, res.body).toBe(status);
      expect(res.json()).toMatchObject({ code });
      return res.json<Record<string, unknown>>();
    };
    const before = await version(t.sessionId);

    expectCode(
      await add({ menuItemId: t.fattoush.id, optionIds: [t.lemon], quantity: 0 }),
      422,
      'QTY_RANGE',
    );
    expectCode(
      await add({ menuItemId: t.fattoush.id, optionIds: [t.lemon], quantity: 21 }),
      422,
      'QTY_RANGE',
    );
    expectCode(
      await add({ menuItemId: t.fattoush.id, optionIds: [t.lemon], note: 'x'.repeat(141) }),
      422,
      'NOTE_TOO_LONG',
    );
    // No dressing on a salad that needs one, and bread that cannot be left out.
    const rules = expectCode(
      await add({ menuItemId: t.fattoush.id, removedIngredientIds: [t.bread] }),
      422,
      'OPTION_RULES',
    );
    expect(rules.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'ingredient_not_removable', ingredientId: t.bread }),
      ]),
    );
    expect((rules.issues as unknown[]).length).toBe(2);
    // A size the dish does not have.
    expectCode(
      await add({ menuItemId: t.mixedGrill.id, variantId: uuidv7() }),
      422,
      'OPTION_RULES',
    );
    expectCode(await add({ menuItemId: uuidv7() }), 409, 'ITEM_UNAVAILABLE');
    expectCode(await add({ menuItemId: t.manakish.id }), 409, 'SCHEDULE_CLOSED');

    // The kitchen runs out of grill: 86.
    const out = await t.client.patch(
      `${base(t.rid)}/items/${t.mixedGrill.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(out.statusCode, out.body).toBe(200);
    expectCode(await add({ menuItemId: t.mixedGrill.id }), 409, 'ITEM_UNAVAILABLE');

    // Both dressings sold out: the salad cannot be made.
    for (const id of [t.lemon, t.pomegranate]) {
      const off = await t.client.patch(
        `${base(t.rid)}/modifier-options/${id}/availability`,
        { isAvailable: false },
        key(),
      );
      expect(off.statusCode, off.body).toBe(200);
    }
    expectCode(
      await add({ menuItemId: t.fattoush.id, optionIds: [t.lemon] }),
      409,
      'ITEM_UNAVAILABLE',
    );

    // Nothing above touched the table.
    expect(await version(t.sessionId)).toBe(before);
    expect((await events(t.sessionId)).filter((e) => e.type.startsWith('item.'))).toEqual([]);
  });

  it('takes no lines once ordering is off, the bill is asked for, or the table is closed', async () => {
    const t = await table('closed');
    const body = { menuItemId: t.fattoush.id, quantity: 1, optionIds: [t.lemon] };
    const added = await call(t.rami, 'POST', items(t.sessionId), body);
    expect(added.statusCode, added.body).toBe(201);
    const itemId = added.json<SessionItemResult>().item.id;

    const off = await t.client.patch(base(t.rid), { orderingMode: 'browse_only' }, key());
    expect(off.statusCode, off.body).toBe(200);
    const refused = await call(t.rami, 'POST', items(t.sessionId), body);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    const edit = await call(t.rami, 'PATCH', `${items(t.sessionId)}/${itemId}`, { quantity: 2 });
    expect(edit.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    // Taking a line back off is always allowed while the table is open.
    const back = await t.client.patch(
      base(t.rid),
      { orderingMode: 'diner_with_approval', groupOrderingEnabled: true },
      key(),
    );
    expect(back.statusCode, back.body).toBe(200);

    await query(`update table_sessions set status = 'bill_requested' where id = $1`, [t.sessionId]);
    for (const res of [
      await call(t.rami, 'POST', items(t.sessionId), body),
      await call(t.rami, 'PATCH', `${items(t.sessionId)}/${itemId}`, { quantity: 2 }),
      await call(t.rami, 'DELETE', `${items(t.sessionId)}/${itemId}`),
      await call(t.rami, 'POST', `${items(t.sessionId)}/${itemId}/move`, {
        toParticipantId: t.lina.participantId,
      }),
    ]) {
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: 'SESSION_NOT_OPEN' });
    }

    await query(`update table_sessions set status = 'closed', closed_at = now() where id = $1`, [
      t.sessionId,
    ]);
    const gone = await call(t.rami, 'POST', items(t.sessionId), body);
    expect(gone.statusCode, gone.body).toBe(410);
    expect(gone.json()).toMatchObject({ code: 'SESSION_CLOSED' });
  });

  it('lets only the owner edit, remove or move a draft, and re-prices each edit', async () => {
    const t = await table('owner');
    const added = await call(t.rami, 'POST', items(t.sessionId), {
      menuItemId: t.mixedGrill.id,
      variantId: t.large,
      quantity: 1,
    });
    expect(added.statusCode, added.body).toBe(201);
    const line = added.json<SessionItemResult>().item;
    expect(line).toMatchObject({ unitPriceMinor: 1900, variantName: { en: 'Large' } });
    const url = `${items(t.sessionId)}/${line.id}`;

    const notMine = await call(t.lina, 'PATCH', url, { quantity: 3 });
    expect(notMine.statusCode, notMine.body).toBe(403);
    expect(notMine.json()).toMatchObject({ code: 'NOT_ITEM_OWNER' });
    for (const res of [
      await call(t.lina, 'DELETE', url),
      await call(t.lina, 'POST', `${url}/move`, { toParticipantId: t.lina.participantId }),
    ]) {
      expect(res.json()).toMatchObject({ code: 'NOT_ITEM_OWNER' });
    }

    const resized = await call(t.rami, 'PATCH', url, { variantId: t.small, quantity: 3 });
    expect(resized.statusCode, resized.body).toBe(200);
    const after = resized.json<SessionItemResult>();
    expect(after.item).toMatchObject({
      id: line.id,
      variantId: t.small,
      variantName: { en: 'Small' },
      quantity: 3,
      unitPriceMinor: 1200,
      lineTotalMinor: 3600,
    });

    // The same choices again change nothing and tell nobody.
    const same = await call(t.rami, 'PATCH', url, { quantity: 3 });
    expect(same.statusCode, same.body).toBe(200);
    expect(same.json<SessionItemResult>().session.version).toBe(after.session.version);

    // A price change reaches the line the next time it is edited, never before.
    const priced = await t.client.put(
      `${base(t.rid)}/items/${t.mixedGrill.id}/variants`,
      {
        variants: [
          { id: t.small, name: { en: 'Small' }, priceMinor: 1300, isDefault: false },
          { id: t.large, name: { en: 'Large' }, priceMinor: 1900, isDefault: true },
        ],
      },
      key(),
    );
    expect(priced.statusCode, priced.body).toBe(200);
    expect((await t.client.post(`${base(t.rid)}/menu/publish`, {}, key())).statusCode).toBe(200);
    const [stored] = await query<{ unit: number }>(
      'select unit_price_minor as unit from session_items where id = $1',
      [line.id],
    );
    expect(stored?.unit).toBe(1200);
    const repriced = await call(t.rami, 'PATCH', url, { quantity: 2 });
    expect(repriced.json<SessionItemResult>().item).toMatchObject({
      unitPriceMinor: 1300,
      lineTotalMinor: 2600,
    });

    // Rami hands the grill to Lina; now only she can change it.
    const moved = await call(t.rami, 'POST', `${url}/move`, {
      toParticipantId: t.lina.participantId,
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json<SessionItemResult>().item.participantId).toBe(t.lina.participantId);
    expect((await call(t.rami, 'PATCH', url, { quantity: 1 })).json()).toMatchObject({
      code: 'NOT_ITEM_OWNER',
    });

    const removed = await call(t.lina, 'DELETE', url);
    expect(removed.statusCode, removed.body).toBe(200);
    const result = removed.json<SessionItemRemovedResult>();
    expect(result.itemId).toBe(line.id);
    const last = (await events(t.sessionId)).at(-1);
    expect(last).toMatchObject({
      type: 'item.removed',
      payload: { itemId: line.id, sessionVersion: result.session.version },
    });
    const state = await call(t.rami, 'GET', `/v1/public/sessions/${t.sessionId}/state`);
    expect(state.json<SessionState>().items).toEqual([]);

    const again = await call(t.lina, 'PATCH', url, { quantity: 1 });
    expect(again.statusCode, again.body).toBe(404);
    expect(again.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('moves a draft only to someone still at the table, and leaves sent lines alone', async () => {
    const t = await table('move');
    const add = async () => {
      const res = await call(t.rami, 'POST', items(t.sessionId), {
        menuItemId: t.fattoush.id,
        quantity: 1,
        optionIds: [t.lemon],
      });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<SessionItemResult>().item.id;
    };
    const first = await add();

    const nobody = await call(t.rami, 'POST', `${items(t.sessionId)}/${first}/move`, {
      toParticipantId: uuidv7(),
    });
    expect(nobody.statusCode, nobody.body).toBe(409);
    expect(nobody.json()).toMatchObject({ code: 'MOVE_TARGET_INVALID' });
    await query(`update session_participants set status = 'left' where id = $1`, [
      t.lina.participantId,
    ]);
    const left = await call(t.rami, 'POST', `${items(t.sessionId)}/${first}/move`, {
      toParticipantId: t.lina.participantId,
    });
    expect(left.json()).toMatchObject({ code: 'MOVE_TARGET_INVALID' });

    // A line already sent to the kitchen is no longer a draft.
    await query(`update session_items set status = 'pending_approval' where id = $1`, [first]);
    const sent = await call(t.rami, 'PATCH', `${items(t.sessionId)}/${first}`, { quantity: 2 });
    expect(sent.statusCode, sent.body).toBe(409);
    expect(sent.json()).toMatchObject({ code: 'ITEM_NOT_DRAFT' });
    const unknown = await call(t.rami, 'DELETE', `${items(t.sessionId)}/${uuidv7()}`);
    expect(unknown.statusCode, unknown.body).toBe(404);
  });

  it('keeps a line readable after its kitchen station and a left-out ingredient are deleted', async () => {
    const t = await table('names');
    const added = await call(t.rami, 'POST', items(t.sessionId), {
      menuItemId: t.fattoush.id,
      quantity: 1,
      optionIds: [t.lemon],
      removedIngredientIds: [t.onion],
    });
    expect(added.statusCode, added.body).toBe(201);
    const line = added.json<SessionItemResult>().item;

    const station = await t.client.delete(`${base(t.rid)}/kitchen-stations/${t.grill.id}`, key());
    expect(station.statusCode, station.body).toBe(204);
    const ingredients = await t.client.put(
      `${base(t.rid)}/items/${t.fattoush.id}/ingredients`,
      { ingredients: [{ id: t.bread, name: { en: 'Bread' }, isKey: true, isRemovable: false }] },
      key(),
    );
    expect(ingredients.statusCode, ingredients.body).toBe(200);
    expect((await t.client.post(`${base(t.rid)}/menu/publish`, {}, key())).statusCode).toBe(200);

    const state = await call(t.lina, 'GET', `/v1/public/sessions/${t.sessionId}/state`);
    expect(state.statusCode, state.body).toBe(200);
    expect(state.json<SessionState>().items).toEqual([line]);
    expect(line.removedIngredients).toEqual([{ ingredientId: t.onion, name: { en: 'Onion' } }]);
    const [row] = await query<{ station: string | null; name: Record<string, string> | null }>(
      `select kitchen_station_id as station, kitchen_station_name_snapshot as name
         from session_items where id = $1`,
      [line.id],
    );
    expect(row).toEqual({ station: t.grill.id, name: { en: 'Grill' } });

    // An edit now checks against the menu as it is: the onion is gone from the dish.
    const edit = await call(t.rami, 'PATCH', `${items(t.sessionId)}/${line.id}`, { quantity: 2 });
    expect(edit.statusCode, edit.body).toBe(422);
    expect(edit.json()).toMatchObject({ code: 'OPTION_RULES' });
    const fixed = await call(t.rami, 'PATCH', `${items(t.sessionId)}/${line.id}`, {
      quantity: 2,
      removedIngredientIds: [],
    });
    expect(fixed.statusCode, fixed.body).toBe(200);
    // The new station is none: the dish no longer goes anywhere in particular.
    const [now] = await query<{ station: string | null }>(
      'select kitchen_station_id as station from session_items where id = $1',
      [line.id],
    );
    expect(now?.station).toBeNull();
  });

  it('refuses the null character in a note, a call or a menu name with 400, not 500 (security review of Phase 4, L1)', async () => {
    const t = await table('nul');
    const before = await version(t.sessionId);
    const refused = (res: Awaited<ReturnType<typeof call>>) => {
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    };
    // Before the fix each of these reached PostgreSQL, which cannot store U+0000: 500 INTERNAL.
    refused(
      await call(t.rami, 'POST', items(t.sessionId), {
        menuItemId: t.fattoush.id,
        optionIds: [t.lemon],
        quantity: 1,
        note: 'no\u0000ice',
      }),
    );
    refused(
      await call(t.lina, 'POST', `/v1/public/sessions/${t.sessionId}/waiter-calls`, {
        type: 'other',
        note: 'a\u0000b',
      }),
    );
    refused(await t.client.post(`${base(t.rid)}/categories`, { name: { en: 'a\u0000b' } }, key()));
    expect(await version(t.sessionId)).toBe(before);
    const kept = await query<{ n: string }>(
      'select count(*) as n from waiter_calls where session_id = $1',
      [t.sessionId],
    );
    expect(kept[0]?.n).toBe('0');

    // Other control characters are still the diner's own words, kept as typed.
    const fine = await call(t.rami, 'POST', items(t.sessionId), {
      menuItemId: t.fattoush.id,
      optionIds: [t.lemon],
      quantity: 1,
      note: 'no ice\nthanks',
    });
    expect(fine.statusCode, fine.body).toBe(201);
  });
});
