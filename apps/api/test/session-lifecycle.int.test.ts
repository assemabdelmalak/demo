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
  type MenuItemView,
  type ModifierGroupView,
  type OrderingMode,
  type MemberRole,
  type MyParticipant,
  type SendRoundResult,
  type SessionItemResult,
  type SessionParticipantResult,
  type StaffTableDetail,
  type SessionState,
  type CloseSessionResult,
  isLongOpen,
  type LiveFloor,
  realtimeRooms,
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
  return `life-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)('the table session’s life (P4-T12, ADR-065)', () => {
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
    orderingMode: OrderingMode = 'diner_with_approval',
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
    const mezze = await made<{ id: string }>('categories', { name: { en: 'Mezze' } });
    const fattoush = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Fattoush', ar: 'فتوش' },
      basePriceMinor: 600,
      modifierGroupIds: [dressing.id],
    });
    const hummus = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Hummus' },
      basePriceMinor: 400,
    });
    await publish(client, rid);
    const t5 = await made<DiningTableView>('tables', { label: '5' });
    const t7 = await made<DiningTableView>('tables', { label: '7' });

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
    return {
      client,
      rid,
      sessionId,
      rami,
      lina,
      nour,
      fattoush,
      hummus,
      lemon,
      t5,
      t7,
      orgId: await orgOf(rid),
    };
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

  const orgOf = async (rid: string) => {
    const [row] = await query<{ organization_id: string }>(
      'select organization_id from restaurants where id = $1',
      [rid],
    );
    if (!row) throw new Error('no restaurant');
    return row.organization_id;
  };

  /** Someone of the given role in the table's organisation, signed in on the console. */
  async function member(t: Table, role: MemberRole) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(`life-${role}`);
    await client.post('/v1/auth/sign-up/email', { name: role, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const [user] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
    if (!user) throw new Error('no user');
    await query('insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)', [
      uuidv7(),
      user.id,
      t.orgId,
      role,
    ]);
    const active = await client.post('/v1/auth/organization/set-active', {
      organizationId: t.orgId,
    });
    expect(active.statusCode, active.body).toBe(200);
    return client;
  }

  async function detail(t: Table, client: TestBrowser = t.client): Promise<StaffTableDetail> {
    const res = await client.get(`${base(t.rid)}/sessions/${t.sessionId}`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    return res.json<StaffTableDetail>();
  }

  const auditOf = (entityId: string) =>
    query<{ action: string; actor_type: string; after: Record<string, unknown> }>(
      'select action, actor_type, after from audit_logs where entity_id = $1 order by created_at',
      [entityId],
    );

  const sessions = (sid: string) => `/v1/public/sessions/${sid}`;
  const leave = (t: Table, who: Phone) =>
    call(who, 'POST', `${sessions(t.sessionId)}/participants/me/leave`);
  const hostRemove = (t: Table, who: Phone, pid: string) =>
    call(who, 'POST', `${sessions(t.sessionId)}/participants/${pid}/remove`);
  const staffRemove = (t: Table, pid: string, client: TestBrowser = t.client) =>
    client.post(`${base(t.rid)}/sessions/${t.sessionId}/participants/${pid}/remove`, {}, key());
  const close = (t: Table, client: TestBrowser = t.client, body: Record<string, unknown> = {}) =>
    client.post(`${base(t.rid)}/sessions/${t.sessionId}/close`, body, key());
  const rate = (t: Table, who: Phone, rating: number) =>
    call(who, 'POST', `${sessions(t.sessionId)}/feedback`, { rating });
  const pid = (who: Phone) => who.participantId ?? '';

  /** Sends the person's drafts; at a `diner_direct` table they are accepted at once. */
  async function sent(t: Table, who: Phone, dish: 'fattoush' | 'hummus' = 'hummus') {
    const item = await add(t, who, dish);
    const res = await send(t, who, { mode: 'mine' });
    expect(res.statusCode, res.body).toBe(201);
    return { item, round: res.json<SendRoundResult>().round };
  }

  it('lets a person leave: what they sent stays theirs, their drafts come off (E3)', async () => {
    const t = await table('leave', 'diner_direct');
    const { item: hummus } = await sent(t, t.lina);
    const draft = await add(t, t.lina, 'fattoush');
    // Rami's draft is shared with Lina; she comes out of that split.
    const shared = await add(t, t.rami, 'hummus');
    const split = await call(t.rami, 'PUT', `${sessions(t.sessionId)}/items/${shared.id}/shares`, {
      shares: [
        { participantId: pid(t.rami), weight: 1 },
        { participantId: pid(t.lina), weight: 1 },
      ],
    });
    expect(split.statusCode, split.body).toBe(200);
    const before = await version(t.sessionId);

    const res = await leave(t, t.lina);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const left = res.json<MyParticipant>();
    expect(left.participant).toMatchObject({ id: pid(t.lina), status: 'left', role: 'guest' });
    expect(left.session.version).toBe((before ?? 0) + 1);

    const seen = await state(t, t.rami);
    expect(seen.participants.find((p) => p.id === pid(t.lina))?.status).toBe('left');
    const lines = new Map(seen.items.map((line) => [line.id, line]));
    expect(lines.get(hummus.id)).toMatchObject({ participantId: pid(t.lina), status: 'accepted' });
    expect(lines.has(draft.id)).toBe(false);
    expect(lines.get(shared.id)?.shares).toEqual([]);

    // One version, every change in it: the person, the draft taken off, the split.
    const said = (await events(t.sessionId)).filter(
      (event) => event.payload.sessionVersion === (before ?? 0) + 1,
    );
    expect(said.map((event) => event.type)).toEqual([
      'participant.left',
      'item.removed',
      'item.upserted',
    ]);
    expect(said[0]?.payload).toMatchObject({ reason: 'left' });
    expect(said[0]?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
    ]);

    // Her phone is no longer at the table; it can join again and is let straight in.
    expect((await call(t.lina, 'GET', `${sessions(t.sessionId)}/state`)).statusCode).toBe(403);
    expect((await leave(t, t.lina)).statusCode).toBe(403);
    const back = await join(t.lina, t.t5.qrToken, 'Lina');
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json<MyParticipant>().participant).toMatchObject({ status: 'active' });

    const audits = await auditOf(pid(t.lina));
    expect(audits.map((entry) => [entry.action, entry.actor_type])).toContainEqual([
      'session.leave',
      'diner',
    ]);
  });

  it('hands the host’s role to the earliest-joined person still there (E2)', async () => {
    const t = await table('host');
    const res = await leave(t, t.rami);
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json<MyParticipant>().session;
    expect(after.hostParticipantId).toBe(pid(t.lina));
    const types = (await events(t.sessionId))
      .filter((event) => event.payload.sessionVersion === after.version)
      .map((event) => event.type);
    expect(types).toEqual(['participant.left', 'participant.updated', 'session.updated']);
    const seen = await state(t, t.nour);
    expect(seen.participants.find((p) => p.id === pid(t.lina))?.role).toBe('host');
    expect(seen.participants.find((p) => p.id === pid(t.rami))?.role).toBe('guest');

    // A guest staff added has no phone: never the host.
    const guest = await t.client.post(
      `${base(t.rid)}/sessions/${t.sessionId}/guests`,
      { displayName: 'Teta' },
      key(),
    );
    expect(guest.statusCode, guest.body).toBe(201);
    expect((await leave(t, t.lina)).json<MyParticipant>().session.hostParticipantId).toBe(
      pid(t.nour),
    );
    expect((await leave(t, t.nour)).json<MyParticipant>().session.hostParticipantId).toBeNull();
    // With nobody to lead the table, the next phone in becomes its host.
    const back = await join(t.rami, t.t5.qrToken, 'Rami');
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json<MyParticipant>().session.hostParticipantId).toBe(pid(t.rami));
  });

  it('lets the host remove someone with nothing sent, and nobody else (GO §3.4, §6)', async () => {
    const t = await table('remove', 'diner_direct');
    await sent(t, t.lina);
    const draft = await add(t, t.nour, 'hummus');

    expect((await hostRemove(t, t.lina, pid(t.nour))).statusCode).toBe(403);
    const self = await hostRemove(t, t.rami, pid(t.rami));
    expect(self.statusCode, self.body).toBe(403);
    const busy = await hostRemove(t, t.rami, pid(t.lina));
    expect(busy.statusCode, busy.body).toBe(409);
    expect(busy.json<{ code: string }>().code).toBe('PARTICIPANT_HAS_ITEMS');

    const res = await hostRemove(t, t.rami, pid(t.nour));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<SessionParticipantResult>().participant.status).toBe('removed');
    const seen = await state(t, t.rami);
    expect(seen.participants.map((p) => p.id)).not.toContain(pid(t.nour));
    expect(seen.items.map((line) => line.id)).not.toContain(draft.id);
    expect((await events(t.sessionId)).at(-2)?.payload).toMatchObject({ reason: 'removed' });
    expect((await hostRemove(t, t.rami, pid(t.nour))).statusCode).toBe(404);
    // Removed, Nour's phone asks again to come back.
    const again = await join(t.nour, t.t5.qrToken, 'Nour');
    expect(again.statusCode, again.body).toBe(202);

    // Each phone on its own: nobody is host, so nobody removes anyone.
    const solo = await table('remove-solo', 'diner_direct', false);
    const refused = await hostRemove(solo, solo.rami, pid(solo.lina));
    expect(refused.json<{ code: string }>().code).toBe('GROUP_ORDERING_OFF');
  });

  it('lets staff remove a person once their dishes went to someone else', async () => {
    const t = await table('staff-remove', 'diner_direct');
    const { item } = await sent(t, t.lina);
    const busy = await staffRemove(t, pid(t.lina));
    expect(busy.statusCode, busy.body).toBe(409);
    expect(busy.json<{ code: string }>().code).toBe('PARTICIPANT_HAS_ITEMS');

    const moved = await t.client.post(
      `${base(t.rid)}/session-items/${item.id}/move`,
      { toParticipantId: pid(t.nour) },
      key(),
    );
    expect(moved.statusCode, moved.body).toBe(200);
    const waiter = await member(t, 'staff');
    const res = await staffRemove(t, pid(t.lina), waiter);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json<SessionParticipantResult>().participant.status).toBe('removed');
    const audits = await auditOf(pid(t.lina));
    expect(audits.at(-1)).toMatchObject({
      action: 'session_participant.remove',
      actor_type: 'user',
      after: { status: 'removed', by: 'staff' },
    });
    // The host can be removed too; the role moves on (E2).
    const host = await staffRemove(t, pid(t.rami));
    expect(host.json<SessionParticipantResult>().session.hostParticipantId).toBe(pid(t.nour));
    // A kitchen member cannot.
    const kitchen = await member(t, 'kitchen');
    expect((await staffRemove(t, pid(t.nour), kitchen)).statusCode).toBe(403);
  });

  it('lets staff let in someone waiting at a locked table, who leads it when nobody else is there (ADR-059)', async () => {
    const t = await table('staff-let-in');
    const locked = await call(t.rami, 'POST', `${sessions(t.sessionId)}/lock`);
    expect(locked.statusCode, locked.body).toBe(200);
    const karim = await phone();
    const omar = await phone();
    expect((await join(karim, t.t5.qrToken, 'Karim')).statusCode).toBe(202);
    expect((await join(omar, t.t5.qrToken, 'Omar')).statusCode).toBe(202);
    const letIn = (who: string, client: TestBrowser = t.client) =>
      client.post(`${base(t.rid)}/sessions/${t.sessionId}/participants/${who}/approve`, {}, key());

    // A kitchen member cannot; nobody by an unknown ID; someone already in is not waiting.
    const kitchen = await member(t, 'kitchen');
    expect((await letIn(pid(karim), kitchen)).statusCode).toBe(403);
    expect((await letIn(uuidv7())).statusCode).toBe(404);
    const inAlready = await letIn(pid(t.lina));
    expect(inAlready.statusCode, inAlready.body).toBe(409);
    expect(inAlready.json<{ code: string }>().code).toBe('NOT_PENDING');

    // A waiter lets Karim in: one version, the table and staff hear it, the host stays host.
    const waiter = await member(t, 'staff');
    const before = await version(t.sessionId);
    const res = await letIn(pid(karim), waiter);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const answer = res.json<SessionParticipantResult>();
    expect(answer.participant).toMatchObject({ id: pid(karim), status: 'active', role: 'guest' });
    expect(answer.session.hostParticipantId).toBe(pid(t.rami));
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);
    const joined = (await events(t.sessionId)).at(-1);
    expect(joined?.type).toBe('participant.joined');
    expect(joined?.room).toEqual(
      expect.arrayContaining([
        realtimeRooms.session(t.sessionId),
        realtimeRooms.restaurantStaff(t.rid),
      ]),
    );
    expect((await auditOf(pid(karim))).at(-1)).toMatchObject({
      action: 'session.join_approve',
      actor_type: 'user',
      after: { status: 'active', by: 'staff', becameHost: false },
    });
    // Karim's phone, which asks while it waits, now finds itself in and reads the table.
    const me = await call(karim, 'GET', `${sessions(t.sessionId)}/participants/me`);
    expect(me.json<MyParticipant>().participant.status).toBe('active');
    expect((await state(t, karim)).participants.map((p) => p.id)).toContain(pid(karim));
    // A second tablet answering the same person is told it is done.
    expect((await letIn(pid(karim))).json<{ code: string }>().code).toBe('NOT_PENDING');

    // Everyone in leaves while Omar still waits; let in, Omar leads the table.
    for (const who of [t.rami, t.lina, t.nour, karim]) {
      expect((await leave(t, who)).statusCode).toBe(200);
    }
    const omarIn = await letIn(pid(omar), waiter);
    expect(omarIn.statusCode, omarIn.body).toBe(200);
    const led = omarIn.json<SessionParticipantResult>();
    expect(led.participant).toMatchObject({ status: 'active', role: 'host' });
    expect(led.session.hostParticipantId).toBe(pid(omar));
    expect((await events(t.sessionId)).slice(-2).map((e) => e.type)).toEqual([
      'participant.joined',
      'session.updated',
    ]);
  });

  it('closes a table: phones get the thank-you screen, old tabs 410, a new scan a new session (E13, E15)', async () => {
    const t = await table('close');
    const { round } = await sent(t, t.lina);
    const water = await callStaff(t, t.rami, 'water');
    expect(water.statusCode, water.body).toBe(201);
    // No rating while the table is open.
    const early = await rate(t, t.rami, 5);
    expect(early.json<{ code: string }>().code).toBe('SESSION_NOT_ENDED');

    // An order still waits for staff: decide it first.
    const waiting = await close(t);
    expect(waiting.statusCode, waiting.body).toBe(409);
    expect(waiting.json<{ code: string }>().code).toBe('ROUNDS_PENDING');
    const decided = await t.client.post(
      `${base(t.rid)}/rounds/${round.id}/decide`,
      { decisions: [{ itemId: (await detail(t)).items[0]?.id, accept: true }] },
      key(),
    );
    expect(decided.statusCode, decided.body).toBe(200);

    // A kitchen member cannot close; a waiter can, once everybody's part is paid (P5-T04.a).
    const kitchen = await member(t, 'kitchen');
    expect((await close(t, kitchen)).statusCode).toBe(403);
    const waiter = await member(t, 'staff');
    const paid = await waiter.post(
      `${base(t.rid)}/sessions/${t.sessionId}/payments`,
      { method: 'card', allocations: [{ participantId: pid(t.lina), amountMinor: 400 }] },
      key(),
    );
    expect(paid.statusCode, paid.body).toBe(200);
    const before = await version(t.sessionId);
    const res = await close(t, waiter);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json<CloseSessionResult>().session).toMatchObject({
      status: 'closed',
      version: (before ?? 0) + 1,
    });
    // Each phone hears it in its own room, with its own receipt's link alone (ADR-073).
    const closing = (await events(t.sessionId)).filter((event) => event.type === 'session.closed');
    expect(closing.map((event) => event.room)).toEqual([
      ...[t.rami, t.lina, t.nour].map((who) => [realtimeRooms.participant(pid(who))]),
      [realtimeRooms.restaurantStaff(t.rid), realtimeRooms.restaurantKitchen(t.rid)],
    ]);
    for (const event of closing) {
      expect(event.payload).toMatchObject({
        status: 'closed',
        sessionVersion: (before ?? 0) + 1,
      });
    }
    expect(closing.map((event) => (event.payload.receiptUrls as string[]).length)).toEqual([
      0, 1, 0, 0,
    ]);
    const [row] = await query<{ closed: boolean; by: string | null }>(
      'select closed_at is not null as closed, closed_by_user_id as by from table_sessions where id = $1',
      [t.sessionId],
    );
    expect(row).toMatchObject({ closed: true });
    expect(row?.by).not.toBeNull();
    expect(
      await query<{ status: string }>(
        'select status::text from waiter_calls where session_id = $1',
        [t.sessionId],
      ),
    ).toEqual([{ status: 'cancelled' }]);
    expect((await auditOf(t.sessionId)).map((entry) => entry.action)).toContain('session.close');

    // Every phone's token answers 410 (E15), and closing again too.
    for (const who of [t.rami, t.lina, t.nour]) {
      const gone = await call(who, 'GET', `${sessions(t.sessionId)}/state`);
      expect(gone.statusCode, gone.body).toBe(410);
      expect(gone.json<{ code: string }>().code).toBe('SESSION_CLOSED');
    }
    expect((await close(t)).statusCode).toBe(410);
    // The floor no longer shows the table as taken.
    const floor = await t.client.get(`${base(t.rid)}/live`);
    expect(
      floor.json<LiveFloor>().tables.find((table) => table.id === t.t5.id)?.session,
    ).toBeNull();

    // The thank-you screen's rating: 1 to 5, a second one replaces the first, numbers only.
    expect((await rate(t, t.rami, 6)).statusCode).toBe(400);
    expect((await rate(t, t.rami, 5)).statusCode).toBe(200);
    const again = await rate(t, t.rami, 3);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toEqual({ rating: 3 });
    expect((await rate(t, t.lina, 4)).statusCode).toBe(200);
    const [kept] = await query<{ feedback: unknown }>(
      'select feedback from table_sessions where id = $1',
      [t.sessionId],
    );
    expect(kept?.feedback).toEqual(
      expect.arrayContaining([
        { participantId: pid(t.rami), rating: 3 },
        { participantId: pid(t.lina), rating: 4 },
      ]),
    );
    expect(kept?.feedback).toHaveLength(2);

    // The next scan of the table opens a new session (E13).
    const next = await join(t.rami, t.t5.qrToken, 'Rami');
    expect(next.statusCode, next.body).toBe(201);
    expect(next.json<MyParticipant>().session.id).not.toBe(t.sessionId);
  });

  it('asks no rating of someone removed, and flags a table open 4 hours on the floor', async () => {
    const t = await table('flag');
    expect((await hostRemove(t, t.rami, pid(t.nour))).statusCode).toBe(200);
    const floor = (await t.client.get(`${base(t.rid)}/live`)).json<LiveFloor>();
    const tile = floor.tables.find((table) => table.id === t.t5.id)?.session;
    if (!tile) throw new Error('no session on the floor');
    const opened = Date.parse(tile.openedAt);
    expect(isLongOpen(tile, new Date(opened + 4 * 3_600_000 - 1))).toBe(false);
    expect(isLongOpen(tile, new Date(opened + 4 * 3_600_000))).toBe(true);

    expect((await close(t)).statusCode).toBe(200);
    expect((await rate(t, t.nour, 5)).statusCode).toBe(403);
    expect((await rate(t, t.rami, 5)).statusCode).toBe(200);
  });

  const callStaff = (t: Table, who: Phone, type: string) =>
    call(who, 'POST', `${sessions(t.sessionId)}/waiter-calls`, { type });
});
