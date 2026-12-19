import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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
  type BumpRoundResult,
  type DiningTableView,
  type JoinTableResult,
  type KitchenBoard,
  type KitchenLineResult,
  type LiveFloor,
  type MenuItemView,
  type ModifierGroupView,
  type OrderingMode,
  realtimeRooms,
  type SendRoundResult,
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
  return `kitchen-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)('the kitchen display (P4-T10, ADR-064)', () => {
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
   * A published menu with a salad that needs a dressing and a plain hummus; one table in the
   * given ordering mode, Rami (host), Lina and Nour at it. With `groupOrdering` off, each phone
   * orders on its own and nobody is host (P4-T08.c).
   */
  async function table(
    label: string,
    orderingMode: OrderingMode = 'diner_direct',
    groupOrdering = true,
  ) {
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
      { orderingMode, groupOrderingEnabled: groupOrdering },
      key(),
    );
    expect(on.statusCode, on.body).toBe(200);

    const made = async <T>(url: string, body: Record<string, unknown>) => {
      const r = await client.post(`${base(rid)}/${url}`, body, key());
      expect(r.statusCode, r.body).toBe(201);
      return r.json<T>();
    };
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
      ],
    });
    const cold = await made<{ id: string }>('kitchen-stations', { name: { en: 'Cold' } });
    const grill = await made<{ id: string }>('kitchen-stations', { name: { en: 'Grill' } });
    const mezze = await made<{ id: string }>('categories', { name: { en: 'Mezze' } });
    const fattoush = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Fattoush', ar: 'فتوش' },
      basePriceMinor: 600,
      modifierGroupIds: [dressing.id],
      kitchenStationId: cold.id,
    });
    const hummus = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Hummus' },
      basePriceMinor: 400,
      kitchenStationId: grill.id,
    });
    await publish(client, rid);
    const t5 = await made<DiningTableView>('tables', { label: '5' });

    const rami = await phone();
    const lina = await phone();
    const nour = await phone();
    const first = await join(rami, t5.qrToken, 'Rami');
    expect(first.statusCode, first.body).toBe(201);
    for (const [who, name] of [
      [lina, 'Lina'],
      [nour, 'Nour'],
    ] as const) {
      const joined = await join(who, t5.qrToken, name);
      expect(joined.statusCode, joined.body).toBe(201);
    }
    const sessionId = first.json<JoinTableResult>().session.id;
    const lemon = dressing.options[0]?.id;
    if (!lemon) throw new Error('no dressing option');
    return { client, rid, sessionId, rami, lina, nour, fattoush, hummus, lemon, cold, grill };
  }

  type Table = Awaited<ReturnType<typeof table>>;

  async function publish(client: TestBrowser, rid: string) {
    const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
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
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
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

  const rounds = (sid: string) => `/v1/public/sessions/${sid}/rounds`;

  async function add(t: Table, who: Phone, dish: 'fattoush' | 'hummus', quantity = 1) {
    const res = await call(who, 'POST', `/v1/public/sessions/${t.sessionId}/items`, {
      menuItemId: t[dish].id,
      quantity,
      optionIds: dish === 'fattoush' ? [t.lemon] : [],
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<SessionItemResult>().item;
  }

  const send = (t: Table, who: Phone, body: Record<string, unknown>, idempotencyKey?: string) =>
    call(who, 'POST', rounds(t.sessionId), body, idempotencyKey);

  async function state(t: Table, who: Phone): Promise<SessionState> {
    const res = await call(who, 'GET', `/v1/public/sessions/${t.sessionId}/state`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<SessionState>();
  }

  const lineStatus = async (itemId: string) =>
    (
      await query<{ status: string; round_id: string | null }>(
        'select status, round_id from session_items where id = $1',
        [itemId],
      )
    )[0];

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

  /** Forgets every person's 10-second send limit, so one test can send twice in a row. */
  beforeEach(async () => {
    const keys = await redis.keys('rl:rounds:*');
    if (keys.length > 0) await redis.del(...keys);
  });

  async function board(t: Table, stationId?: string): Promise<KitchenBoard> {
    const res = await t.client.get(
      `${base(t.rid)}/kitchen${stationId ? `?stationId=${stationId}` : ''}`,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    return res.json<KitchenBoard>();
  }

  const move = (t: Table, itemId: string, from: string, to: string, k = key()) =>
    t.client.post(`${base(t.rid)}/session-items/${itemId}/kitchen-status`, { from, to }, k);
  const bump = (t: Table, roundId: string, body: Record<string, unknown> = {}) =>
    t.client.post(`${base(t.rid)}/rounds/${roundId}/bump`, body, key());
  const serve = (t: Table, itemId: string) =>
    t.client.post(`${base(t.rid)}/session-items/${itemId}/served`, {}, key());

  /** Rami sends two fattoush and a hummus straight to the kitchen; then Lina sends a hummus. */
  async function twoRounds(t: Table) {
    const salad = await add(t, t.rami, 'fattoush', 2);
    const hummus = await add(t, t.rami, 'hummus');
    const ramis = await send(t, t.rami, { mode: 'mine' });
    expect(ramis.statusCode, ramis.body).toBe(201);
    const linas = await add(t, t.lina, 'hummus');
    const hers = await send(t, t.lina, { mode: 'mine' });
    expect(hers.statusCode, hers.body).toBe(201);
    return {
      salad,
      hummus,
      linas,
      rami: ramis.json<SendRoundResult>().round,
      lina: hers.json<SendRoundResult>().round,
    };
  }

  const auditOf = (entityId: string) =>
    query<{ action: string; actor_type: string; before: unknown; after: Record<string, unknown> }>(
      'select action, actor_type, before, after from audit_logs where entity_id = $1 order by created_at',
      [entityId],
    );

  it('shows each order by the time it was accepted, with its table, people and dishes, and filters by station', async () => {
    const t = await table('board');
    const sent = await twoRounds(t);

    const all = await board(t);
    expect(all.stations.map((station) => station.name.en)).toEqual(['Cold', 'Grill']);
    expect(all.tickets.map((ticket) => ticket.roundId)).toEqual([sent.rami.id, sent.lina.id]);
    const [first, second] = all.tickets;
    expect(first).toMatchObject({
      roundNumber: 1,
      sessionId: t.sessionId,
      tableLabel: '5',
      acceptedAt: sent.rami.submittedAt,
      kitchenNote: null,
    });
    expect(
      first?.lines.map((line) => [line.id, line.quantity, line.status, line.personName]),
    ).toEqual(
      [
        [sent.salad.id, 2, 'accepted', 'Rami'],
        [sent.hummus.id, 1, 'accepted', 'Rami'],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    const salad = first?.lines.find((line) => line.id === sent.salad.id);
    expect(salad?.optionsSnapshot.map((option) => option.name.en)).toEqual(['Lemon']);
    expect(salad?.kitchenStationId).toBe(t.cold.id);
    // No prices on the kitchen's screen.
    expect(salad).not.toHaveProperty('lineTotalMinor');
    expect(second?.lines.map((line) => line.personName)).toEqual(['Lina']);

    // The grill sees only the hummus of each order; the cold station only Rami's salad.
    const grill = await board(t, t.grill.id);
    expect(grill.tickets.map((ticket) => ticket.lines.map((line) => line.id))).toEqual([
      [sent.hummus.id],
      [sent.linas.id],
    ]);
    const cold = await board(t, t.cold.id);
    expect(cold.tickets.map((ticket) => ticket.lines.map((line) => line.id))).toEqual([
      [sent.salad.id],
    ]);
  });

  it('leaves a round waiting for staff off the board until they accept it, then times it from the decision', async () => {
    const t = await table('approval', 'diner_with_approval');
    const hummus = await add(t, t.rami, 'hummus');
    const sent = await send(t, t.rami, { mode: 'mine' });
    expect(sent.statusCode, sent.body).toBe(201);
    const round = sent.json<SendRoundResult>().round;
    expect((await board(t)).tickets).toEqual([]);
    // A line still waiting for staff is not the kitchen's to move.
    const early = await move(t, hummus.id, 'accepted', 'preparing');
    expect(early.statusCode, early.body).toBe(409);
    expect(early.json<{ code: string }>().code).toBe('ITEM_NOT_IN_KITCHEN');

    const decided = await t.client.post(
      `${base(t.rid)}/rounds/${round.id}/decide`,
      { decisions: [{ itemId: hummus.id, accept: true }], kitchenNote: 'No rush' },
      key(),
    );
    expect(decided.statusCode, decided.body).toBe(200);
    const [ticket] = (await board(t)).tickets;
    const [row] = await query<{ decided_at: Date }>(
      'select decided_at from order_rounds where id = $1',
      [round.id],
    );
    expect(ticket?.acceptedAt).toBe(row?.decided_at.toISOString());
    expect(ticket?.kitchenNote).toBe('No rush');
  });

  it('moves a tapped dish to preparing and ready: the phone, staff and kitchen hear it once, audited', async () => {
    const t = await table('tap');
    const sent = await twoRounds(t);
    const before = (await version(t.sessionId)) ?? 0;
    const eventsBefore = (await events(t.sessionId)).length;

    const k = key();
    const res = await move(t, sent.salad.id, 'accepted', 'preparing', k);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const moved = res.json<KitchenLineResult>();
    expect(moved.item.status).toBe('preparing');
    expect(moved.session.version).toBe(before + 1);
    expect(await lineStatus(sent.salad.id)).toMatchObject({ status: 'preparing' });

    const heard = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard.map((event) => event.type)).toEqual(['item.upserted']);
    expect(heard[0]?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
      realtimeRooms.restaurantKitchen(t.rid),
    ]);
    expect((await state(t, t.nour)).items.find((item) => item.id === sent.salad.id)?.status).toBe(
      'preparing',
    );

    // The same key again changes nothing.
    const replay = await move(t, sent.salad.id, 'accepted', 'preparing', k);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(await version(t.sessionId)).toBe(before + 1);

    // Another tablet that still saw it as accepted is told where it is now; nothing changes.
    const stale = await move(t, sent.salad.id, 'accepted', 'ready');
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json<{ code: string; currentStatus: string }>()).toMatchObject({
      code: 'ITEM_STATUS_CHANGED',
      currentStatus: 'preparing',
    });
    expect(await version(t.sessionId)).toBe(before + 1);

    const ready = await move(t, sent.salad.id, 'preparing', 'ready');
    expect(ready.statusCode, ready.body).toBe(200);
    // An undo goes back one step.
    const undo = await move(t, sent.salad.id, 'ready', 'preparing');
    expect(undo.statusCode, undo.body).toBe(200);
    expect(await lineStatus(sent.salad.id)).toMatchObject({ status: 'preparing' });
    // Served is the floor's step, not a kitchen move.
    const served = await move(t, sent.salad.id, 'preparing', 'served');
    expect(served.statusCode).toBe(400);

    const audits = (await auditOf(sent.salad.id)).filter(
      (entry) => entry.action === 'session_item.kitchen_status',
    );
    expect(audits.map((entry) => entry.after)).toEqual([
      { status: 'preparing' },
      { status: 'ready' },
      { status: 'preparing' },
    ]);
    expect(audits[0]?.actor_type).toBe('user');
  });

  it('bumps the rest of an order to ready, one station at a time when asked, then has nothing left', async () => {
    const t = await table('bump');
    const sent = await twoRounds(t);
    expect((await move(t, sent.salad.id, 'accepted', 'preparing')).statusCode).toBe(200);

    // The grill bumps only its hummus; the salad keeps cooking.
    const grill = await bump(t, sent.rami.id, { stationId: t.grill.id });
    expect(grill.statusCode, grill.body).toBe(200);
    expect(grill.json<BumpRoundResult>().items.map((item) => [item.id, item.status])).toEqual([
      [sent.hummus.id, 'ready'],
    ]);
    expect(await lineStatus(sent.salad.id)).toMatchObject({ status: 'preparing' });

    const before = (await version(t.sessionId)) ?? 0;
    const rest = await bump(t, sent.rami.id);
    expect(rest.statusCode, rest.body).toBe(200);
    const bumped = rest.json<BumpRoundResult>();
    expect(bumped.items.map((item) => [item.id, item.status])).toEqual([[sent.salad.id, 'ready']]);
    // One version for the whole bump.
    expect(bumped.session.version).toBe(before + 1);

    const again = await bump(t, sent.rami.id);
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json<{ code: string }>().code).toBe('NOTHING_TO_BUMP');
    const [audit] = (await auditOf(sent.rami.id)).filter(
      (entry) => entry.action === 'order_round.bump',
    );
    expect(audit?.after).toMatchObject({
      number: 1,
      stationId: t.grill.id,
      readyItemIds: [sent.hummus.id],
    });
    // Lina's order is untouched.
    expect(await lineStatus(sent.linas.id)).toMatchObject({ status: 'accepted' });
  });

  it('lists ready dishes on the floor until staff serve them, then they leave the kitchen too', async () => {
    const t = await table('serve');
    const sent = await twoRounds(t);
    const early = await serve(t, sent.hummus.id);
    expect(early.statusCode, early.body).toBe(409);
    expect(early.json<{ code: string; currentStatus: string }>()).toMatchObject({
      code: 'ITEM_NOT_READY',
      currentStatus: 'accepted',
    });

    expect((await bump(t, sent.rami.id)).statusCode).toBe(200);
    const floor = await t.client.get(`${base(t.rid)}/live`);
    expect(floor.statusCode, floor.body).toBe(200);
    const ready = floor.json<LiveFloor>().readyLines;
    expect(ready.map((line) => line.item.id).sort()).toEqual(
      [sent.salad.id, sent.hummus.id].sort(),
    );
    expect(ready[0]).toMatchObject({
      sessionId: t.sessionId,
      tableLabel: '5',
      roundNumber: 1,
      personName: 'Rami',
    });

    const served = await serve(t, sent.hummus.id);
    expect(served.statusCode, served.body).toBe(200);
    expect(served.json<KitchenLineResult>().item.status).toBe('served');
    expect((await state(t, t.rami)).items.find((item) => item.id === sent.hummus.id)?.status).toBe(
      'served',
    );
    const after = await t.client.get(`${base(t.rid)}/live`);
    expect(after.json<LiveFloor>().readyLines.map((line) => line.item.id)).toEqual([sent.salad.id]);
    const kitchen = await board(t);
    expect(kitchen.tickets[0]?.lines.map((line) => line.id)).toEqual([sent.salad.id]);
    const [audit] = (await auditOf(sent.hummus.id)).filter(
      (entry) => entry.action === 'session_item.serve',
    );
    expect(audit?.after).toEqual({ status: 'served' });
  });

  it('takes a voided dish off the kitchen, which hears the void', async () => {
    const t = await table('void');
    const sent = await twoRounds(t);
    const eventsBefore = (await events(t.sessionId)).length;
    const voided = await t.client.post(
      `${base(t.rid)}/session-items/${sent.linas.id}/void`,
      { reason: 'Wrong table' },
      key(),
    );
    expect(voided.statusCode, voided.body).toBe(200);
    const heard = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard[0]?.room).toContain(realtimeRooms.restaurantKitchen(t.rid));
    expect((await board(t)).tickets.map((ticket) => ticket.roundId)).toEqual([sent.rami.id]);
  });

  it('keeps a private table’s dish to its person and the kitchen', async () => {
    const t = await table('private', 'diner_direct', false);
    const hummus = await add(t, t.lina, 'hummus');
    expect((await send(t, t.lina, { mode: 'mine' })).statusCode).toBe(201);
    const eventsBefore = (await events(t.sessionId)).length;
    expect((await move(t, hummus.id, 'accepted', 'preparing')).statusCode).toBe(200);
    const heard = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard[0]?.room).toEqual([
      realtimeRooms.participant(t.lina.participantId ?? ''),
      realtimeRooms.restaurantStaff(t.rid),
      realtimeRooms.restaurantKitchen(t.rid),
    ]);
  });

  it('refuses another restaurant’s dish and a table that has closed', async () => {
    const t = await table('closed');
    const other = await table('stranger');
    const sent = await twoRounds(t);
    const foreign = await other.client.post(
      `${base(other.rid)}/session-items/${sent.salad.id}/kitchen-status`,
      { from: 'accepted', to: 'preparing' },
      key(),
    );
    expect(foreign.statusCode, foreign.body).toBe(404);
    expect((await board(other)).tickets).toEqual([]);

    await query("update table_sessions set status = 'closed', closed_at = now() where id = $1", [
      t.sessionId,
    ]);
    // A closed table's dishes leave the board; changing one is refused.
    expect((await board(t)).tickets).toEqual([]);
    const closed = await move(t, sent.salad.id, 'accepted', 'preparing');
    expect(closed.statusCode, closed.body).toBe(410);
    expect((await bump(t, sent.rami.id)).statusCode).toBe(410);
    expect((await serve(t, sent.salad.id)).statusCode).toBe(410);
  });
});
