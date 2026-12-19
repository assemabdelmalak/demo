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
  type DiningTableView,
  type JoinTableResult,
  type LiveFloor,
  type OrderingMode,
  realtimeRooms,
  type SessionState,
  type StaffWaiterCallResult,
  type TableWaiterCallResult,
  uuidv7,
  type WaiterCallResult,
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
  return `calls-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)('waiter calls (P4-T11, ADR-065)', () => {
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

  /** A live restaurant in the given mode with table 5; nobody at it yet. */
  async function restaurant(
    label: string,
    orderingMode: OrderingMode = 'diner_with_approval',
    settings: { groupOrdering?: boolean; lockNewJoinersDefault?: boolean } = {},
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
      {
        orderingMode,
        groupOrderingEnabled: settings.groupOrdering ?? true,
        ...(settings.lockNewJoinersDefault === undefined
          ? {}
          : { lockNewJoinersDefault: settings.lockNewJoinersDefault }),
      },
      key(),
    );
    expect(on.statusCode, on.body).toBe(200);
    const mezze = await client.post(`${base(rid)}/categories`, { name: { en: 'Mezze' } }, key());
    expect(mezze.statusCode, mezze.body).toBe(201);
    const dish = await client.post(
      `${base(rid)}/items`,
      { categoryId: mezze.json<{ id: string }>().id, name: { en: 'Hummus' }, basePriceMinor: 400 },
      key(),
    );
    expect(dish.statusCode, dish.body).toBe(201);
    const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const t5 = await client.post(`${base(rid)}/tables`, { label: '5' }, key());
    expect(t5.statusCode, t5.body).toBe(201);
    return { client, rid, qrToken: t5.json<DiningTableView>().qrToken };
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
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: Record<string, unknown>,
  ) =>
    app.inject({
      method,
      url,
      headers: {
        origin: DINER,
        cookie: who.token ? `${who.cookie}; rm_pt=${who.token}` : who.cookie,
        ...(method === 'PATCH' ? key() : {}),
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { payload } : {}),
      remoteAddress: who.ip,
    });

  /** A person at the table calls staff. */
  const callStaff = (sid: string, who: Phone, type: string, note?: string) =>
    call(who, 'POST', `/v1/public/sessions/${sid}/waiter-calls`, {
      type,
      ...(note ? { note } : {}),
    });

  /** A phone that has not joined calls staff; a silent "Guest" keeps its token. */
  async function callFromTable(who: Phone, qrToken: string, type: string, locale = 'en') {
    const res = await call(who, 'POST', `/v1/public/tables/${qrToken}/waiter-calls`, {
      type,
      locale,
    });
    if (res.statusCode < 300) {
      const body = res.json<TableWaiterCallResult>();
      if (body.token && body.participant) {
        who.token = body.token;
        who.participantId = body.participant.id;
      }
    }
    return res;
  }

  async function state(sid: string, who: Phone): Promise<SessionState> {
    const res = await call(who, 'GET', `/v1/public/sessions/${sid}/state`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<SessionState>();
  }

  async function floor(client: TestBrowser, rid: string): Promise<LiveFloor> {
    const res = await client.get(`${base(rid)}/live`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<LiveFloor>();
  }

  const staff = (client: TestBrowser, rid: string, callId: string, action: 'ack' | 'resolve') =>
    client.post(`${base(rid)}/waiter-calls/${callId}/${action}`, undefined, key());

  const events = (sessionId: string) =>
    query<{ type: string; room: string[]; payload: Record<string, unknown> }>(
      'select type, room, payload from outbox_events where aggregate_id = $1 order by id',
      [sessionId],
    );
  const callEvents = async (sessionId: string) =>
    (await events(sessionId)).filter((event) => event.type === 'waiter_call.updated');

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

  /** Forgets every call limit, so a test starts with none counted. */
  beforeEach(async () => {
    const keys = await redis.keys('rl:calls:*');
    if (keys.length > 0) await redis.del(...keys);
  });

  it('lets a person at the table call staff once per kind, and tells the table and staff', async () => {
    const r = await restaurant('person');
    const rami = await phone();
    const joined = await join(rami, r.qrToken, 'Rami');
    expect(joined.statusCode, joined.body).toBe(201);
    const sid = joined.json<JoinTableResult>().session.id;
    const before = await version(sid);

    const made = await callStaff(sid, rami, 'water');
    expect(made.statusCode, made.body).toBe(201);
    expect(made.headers['cache-control']).toBe('no-store');
    const { call: water, session } = made.json<WaiterCallResult>();
    expect(water).toMatchObject({
      type: 'water',
      status: 'open',
      participantId: rami.participantId,
      acknowledgedAt: null,
    });
    expect(session.version).toBe((before ?? 0) + 1);

    // The phone's state holds it, and the table and staff heard it at the new version.
    expect((await state(sid, rami)).waiterCalls).toEqual([water]);
    const heard = await callEvents(sid);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.room).toEqual([
      realtimeRooms.session(sid),
      realtimeRooms.restaurantStaff(r.rid),
    ]);
    expect(heard[0]?.payload).toMatchObject({ sessionVersion: session.version, call: water });

    // A second tap while it waits brings the same call back: no second ring, no new version.
    const again = await callStaff(sid, rami, 'water');
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<WaiterCallResult>().call.id).toBe(water.id);
    expect(await callEvents(sid)).toHaveLength(1);
    expect(await version(sid)).toBe(session.version);

    // Another kind is its own call; a note goes to staff.
    const bill = await callStaff(sid, rami, 'request_bill', 'Split in two please');
    expect(bill.statusCode, bill.body).toBe(201);

    // Staff mark water done; asking again within a minute is too soon.
    const done = await staff(r.client, r.rid, water.id, 'resolve');
    expect(done.statusCode, done.body).toBe(200);
    const soon = await callStaff(sid, rami, 'water');
    expect(soon.statusCode, soon.body).toBe(429);
    expect(Number(soon.headers['retry-after'])).toBeGreaterThan(0);
    expect(soon.json<{ code: string }>().code).toBe('RATE_LIMITED');

    // The audit log keeps the kind, not the diner's words.
    const audited = await query<{ action: string; after: Record<string, unknown> }>(
      `select action, after from audit_logs where entity_type = 'waiter_call' order by id`,
    );
    const created = audited.filter((row) => row.action === 'waiter_call.create');
    expect(created.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(created)).not.toContain('Split in two');
  });

  it('lets staff say they are on the way, then mark it done, on the floor and the phone', async () => {
    const r = await restaurant('staff');
    const rami = await phone();
    const sid = (await join(rami, r.qrToken, 'Rami')).json<JoinTableResult>().session.id;
    const made = (await callStaff(sid, rami, 'call_waiter', 'High chair')).json<WaiterCallResult>();

    // The floor lists it with its table, the caller and the note; the tile counts it.
    const first = await floor(r.client, r.rid);
    expect(first.calls).toEqual([
      {
        call: made.call,
        sessionId: sid,
        tableId: expect.any(String) as string,
        tableLabel: '5',
        personName: 'Rami',
        note: 'High chair',
      },
    ]);
    expect(first.tables.find((t) => t.label === '5')?.session?.openCallCount).toBe(1);

    const ack = await staff(r.client, r.rid, made.call.id, 'ack');
    expect(ack.statusCode, ack.body).toBe(200);
    const acked = ack.json<StaffWaiterCallResult>().call;
    expect(acked.status).toBe('acknowledged');
    expect(acked.acknowledgedAt).not.toBeNull();
    // "On the way" reaches the phone: its state and the table's room.
    expect((await state(sid, rami)).waiterCalls[0]?.status).toBe('acknowledged');
    const heard = await callEvents(sid);
    expect(heard.at(-1)?.payload).toMatchObject({ call: { status: 'acknowledged' } });
    expect(heard.at(-1)?.room).toContain(realtimeRooms.session(sid));

    // A second tablet's "On my way" changes nothing.
    const twice = await staff(r.client, r.rid, made.call.id, 'ack');
    expect(twice.statusCode, twice.body).toBe(200);
    expect(await callEvents(sid)).toHaveLength(heard.length);

    const done = await staff(r.client, r.rid, made.call.id, 'resolve');
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<StaffWaiterCallResult>().call.status).toBe('resolved');
    const after = await floor(r.client, r.rid);
    expect(after.calls).toEqual([]);
    expect(after.tables.find((t) => t.label === '5')?.session?.openCallCount).toBe(0);
    expect((await state(sid, rami)).waiterCalls[0]?.status).toBe('resolved');

    // Done again changes nothing; "On my way" after done is refused.
    expect((await staff(r.client, r.rid, made.call.id, 'resolve')).statusCode).toBe(200);
    const late = await staff(r.client, r.rid, made.call.id, 'ack');
    expect(late.statusCode, late.body).toBe(409);
    expect(late.json<{ code: string }>().code).toBe('CALL_CLOSED');

    // Another restaurant's staff cannot answer it.
    const other = await restaurant('other');
    const stranger = await staff(other.client, other.rid, made.call.id, 'resolve');
    expect(stranger.statusCode, stranger.body).toBe(404);

    const audited = await query<{ action: string }>(
      `select action from audit_logs where entity_id = $1 order by id`,
      [made.call.id],
    );
    expect(audited.map((row) => row.action)).toEqual([
      'waiter_call.create',
      'waiter_call.acknowledge',
      'waiter_call.resolve',
    ]);
  });

  it('joins a phone that has not joined silently as Guest, who keeps their name on joining', async () => {
    const r = await restaurant('guest');
    const rami = await phone();
    const sid = (await join(rami, r.qrToken, 'Rami')).json<JoinTableResult>().session.id;

    const maya = await phone();
    const res = await callFromTable(maya, r.qrToken, 'water', 'ar');
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json<TableWaiterCallResult>();
    expect(body.participant).toMatchObject({ displayName: 'ضيف', role: 'guest', status: 'active' });
    expect(body.token).toEqual(expect.any(String));
    expect(String(res.headers['set-cookie'])).toContain('rm_pt=');
    expect(body.call.participantId).toBe(body.participant?.id);
    expect(body.session.id).toBe(sid);

    // The table sees the guest join and the call; the guest's token reads the table.
    const types = (await events(sid)).map((event) => event.type);
    expect(types.slice(-2)).toEqual(['participant.joined', 'waiter_call.updated']);
    expect((await state(sid, maya)).waiterCalls.map((c) => c.id)).toEqual([body.call.id]);
    // Calling again from the table brings back the same call.
    const again = await callFromTable(maya, r.qrToken, 'water', 'ar');
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<TableWaiterCallResult>().call.id).toBe(body.call.id);

    // Joining properly afterwards gives the guest the name typed; the host stays the host.
    const named = await join(maya, r.qrToken, 'Maya');
    expect(named.statusCode, named.body).toBe(200);
    expect(named.json<JoinTableResult>().participant).toMatchObject({
      id: body.participant?.id,
      displayName: 'Maya',
      role: 'guest',
    });
    const people = (await state(sid, rami)).participants;
    expect(people.map((person) => person.displayName)).toEqual(['Rami', 'Maya']);
    expect(people[0]?.role).toBe('host');
    // A person with their own name keeps it when the same phone joins again (ADR-059).
    const same = await join(maya, r.qrToken, 'Someone else');
    expect(same.json<JoinTableResult>().participant.displayName).toBe('Maya');
  });

  it('opens a session for a call in a browse-only restaurant, where nobody can join', async () => {
    const r = await restaurant('browse', 'browse_only');
    const nour = await phone();
    const res = await callFromTable(nour, r.qrToken, 'request_bill');
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json<TableWaiterCallResult>();
    expect(body.session.orderingMode).toBe('browse_only');
    expect(body.participant?.displayName).toBe('Guest');

    // The floor sees the table and its call; joining still is not possible.
    const live = await floor(r.client, r.rid);
    expect(live.calls.map((c) => c.call.id)).toEqual([body.call.id]);
    expect(live.tables[0]?.session?.id).toBe(body.session.id);
    const joined = await join(nour, r.qrToken, 'Nour');
    expect(joined.statusCode, joined.body).toBe(409);
    expect(joined.json<{ code: string }>().code).toBe('ORDERING_DISABLED');
    const opened = (await events(body.session.id)).map((event) => event.type);
    expect(opened).toEqual(['session.opened', 'participant.joined', 'waiter_call.updated']);

    // Without the device cookie the phone is turned away; a second call is one a minute.
    const noDevice = await app.inject({
      method: 'POST',
      url: `/v1/public/tables/${r.qrToken}/waiter-calls`,
      headers: { origin: DINER, 'content-type': 'application/json' },
      payload: { type: 'water', locale: 'en' },
    });
    expect(noDevice.statusCode, noDevice.body).toBe(401);
    expect(noDevice.json<{ code: string }>().code).toBe('DEVICE_REQUIRED');
    const resolved = await staff(r.client, r.rid, body.call.id, 'resolve');
    expect(resolved.statusCode, resolved.body).toBe(200);
    const tooSoon = await callFromTable(nour, r.qrToken, 'request_bill');
    expect(tooSoon.statusCode, tooSoon.body).toBe(429);
  });

  it('calls for a locked table without seating the phone, so the host still decides', async () => {
    const r = await restaurant('locked', 'diner_with_approval', { lockNewJoinersDefault: true });
    const rami = await phone();
    const sid = (await join(rami, r.qrToken, 'Rami')).json<JoinTableResult>().session.id;

    const lina = await phone();
    const res = await callFromTable(lina, r.qrToken, 'allergy_help');
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json<TableWaiterCallResult>();
    expect(body.participant).toBeNull();
    expect(body.token).toBeNull();
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(body.call.participantId).toBeNull();

    // Nobody new at the table; staff see the table's call without a name.
    const people = (await state(sid, rami)).participants;
    expect(people.map((person) => person.displayName)).toEqual(['Rami']);
    const live = await floor(r.client, r.rid);
    expect(live.calls).toEqual([expect.objectContaining({ personName: null, tableLabel: '5' })]);
    // The table's own call goes to the table's room, so the host sees someone asked.
    expect((await callEvents(sid))[0]?.room).toContain(realtimeRooms.session(sid));
  });

  it('tells only the caller at a table where each phone orders on its own', async () => {
    const r = await restaurant('private', 'diner_with_approval', { groupOrdering: false });
    const rami = await phone();
    const lina = await phone();
    const sid = (await join(rami, r.qrToken, 'Rami')).json<JoinTableResult>().session.id;
    expect((await join(lina, r.qrToken, 'Lina')).statusCode).toBe(201);

    const made = (await callStaff(sid, rami, 'water')).json<WaiterCallResult>();
    expect((await state(sid, rami)).waiterCalls.map((c) => c.id)).toEqual([made.call.id]);
    expect((await state(sid, lina)).waiterCalls).toEqual([]);
    expect((await callEvents(sid))[0]?.room).toEqual([
      realtimeRooms.participant(rami.participantId ?? ''),
      realtimeRooms.restaurantStaff(r.rid),
    ]);
    const acked = await staff(r.client, r.rid, made.call.id, 'ack');
    expect(acked.statusCode, acked.body).toBe(200);
    for (const event of await callEvents(sid)) {
      expect(event.room).not.toContain(realtimeRooms.session(sid));
    }
  });

  it('refuses a call that is not one of the kinds, or a note too long', async () => {
    const r = await restaurant('refuse');
    const rami = await phone();
    const sid = (await join(rami, r.qrToken, 'Rami')).json<JoinTableResult>().session.id;
    expect((await callStaff(sid, rami, 'dance')).statusCode).toBe(400);
    expect((await callStaff(sid, rami, 'other', 'x'.repeat(141))).statusCode).toBe(400);
    const stranger = await phone();
    const res = await call(stranger, 'POST', `/v1/public/sessions/${sid}/waiter-calls`, {
      type: 'water',
    });
    expect(res.statusCode, res.body).toBe(401);
    const unknown = await callFromTable(stranger, 'AAAAAAAAAAAA', 'water');
    expect(unknown.statusCode, unknown.body).toBe(404);
  });
});
