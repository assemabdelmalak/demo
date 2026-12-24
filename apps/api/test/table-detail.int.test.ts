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
  type PublicTable,
  type SendRoundResult,
  type SessionItemResult,
  type SessionParticipantResult,
  type StaffAddItemResult,
  type StaffMenu,
  type StaffTableDetail,
  type TransferSessionResult,
  type SessionState,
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
  return `detail-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)('a table’s detail for staff (P4-T09.b, ADR-064)', () => {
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
    const email = uniqueEmail(`detail-${role}`);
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

  const staffAdd = (
    t: Table,
    body: Record<string, unknown>,
    k = key(),
    client: TestBrowser = t.client,
  ) => client.post(`${base(t.rid)}/sessions/${t.sessionId}/items`, body, k);

  const hummusFor = (t: Table, participantId: string, quantity = 1) => ({
    participantId,
    menuItemId: t.hummus.id,
    quantity,
  });

  async function staffAdded(t: Table, participantId: string) {
    const res = await staffAdd(t, hummusFor(t, participantId));
    expect(res.statusCode, res.body).toBe(201);
    return res.json<StaffAddItemResult>();
  }

  const lineAction = (
    t: Table,
    itemId: string,
    action: 'move' | 'void',
    body: Record<string, unknown>,
    client: TestBrowser = t.client,
  ) => client.post(`${base(t.rid)}/session-items/${itemId}/${action}`, body, key());

  const setKitchenStatus = (itemId: string, status: string) =>
    query('update session_items set status = $2 where id = $1', [itemId, status]);

  const auditOf = (entityId: string) =>
    query<{ action: string; actor_type: string; after: Record<string, unknown> }>(
      'select action, actor_type, after from audit_logs where entity_id = $1 order by created_at',
      [entityId],
    );

  it('reads the table: everyone with their lines and rounds, and the tables it can move to', async () => {
    const t = await table('read');
    const draft = await add(t, t.lina, 'hummus');
    const sent = await add(t, t.rami, 'fattoush');
    expect((await send(t, t.rami, { mode: 'mine' })).statusCode).toBe(201);

    const seen = await detail(t);
    expect(seen.table).toEqual({ id: t.t5.id, label: '5' });
    expect(seen.participants.map((p) => p.displayName)).toEqual(['Rami', 'Lina', 'Nour']);
    expect(seen.items.map((item) => [item.id, item.status])).toEqual([
      [draft.id, 'draft'],
      [sent.id, 'pending_approval'],
    ]);
    expect(seen.rounds.map((round) => round.number)).toEqual([1]);
    expect(seen.freeTables).toEqual([{ id: t.t7.id, label: '7' }]);
    expect(seen.session).toMatchObject({ id: t.sessionId, status: 'open', billRequestedAt: null });

    // Floor staff read it too; another restaurant's staff do not find it.
    const waiter = await member(t, 'staff');
    expect((await detail(t, waiter)).items).toHaveLength(2);
    const other = await table('read-other');
    const elsewhere = await other.client.get(`${base(other.rid)}/sessions/${t.sessionId}`);
    expect(elsewhere.statusCode, elsewhere.body).toBe(404);
    const kitchen = await member(t, 'kitchen');
    expect((await kitchen.get(`${base(t.rid)}/sessions/${t.sessionId}`)).statusCode).toBe(403);
  });

  it('gives staff the published menu and what is switched off, for the dish picker', async () => {
    const t = await table('menu');
    const off = await t.client.patch(
      `${base(t.rid)}/items/${t.hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect([200, 204]).toContain(off.statusCode);
    const res = await t.client.get(`${base(t.rid)}/live/menu`);
    expect(res.statusCode, res.body).toBe(200);
    const menu = res.json<StaffMenu>();
    expect(Object.keys(menu.menu?.items ?? {})).toEqual(
      expect.arrayContaining([t.hummus.id, t.fattoush.id]),
    );
    expect(menu.unavailable.itemIds).toEqual([t.hummus.id]);
  });

  it('adds a guest without a phone, marked as added by staff everywhere, and a dish for them (E16)', async () => {
    const t = await table('guest');
    const before = await version(t.sessionId);
    const eventsBefore = (await events(t.sessionId)).length;
    const res = await t.client.post(
      `${base(t.rid)}/sessions/${t.sessionId}/guests`,
      { displayName: '  Teta ' },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const guest = res.json<SessionParticipantResult>().participant;
    expect(guest).toMatchObject({
      displayName: 'Teta',
      role: 'guest',
      status: 'active',
      addedByStaff: true,
    });
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);
    const [joined] = (await events(t.sessionId)).slice(eventsBefore);
    expect(joined?.type).toBe('participant.joined');
    expect(joined?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
    ]);
    const [row] = await query<{ device_id: string | null; created_by_staff_user_id: string }>(
      'select device_id, created_by_staff_user_id from session_participants where id = $1',
      [guest.id],
    );
    expect(row?.device_id).toBeNull();
    expect(row?.created_by_staff_user_id).not.toBeNull();
    const phoneSees = await state(t, t.nour);
    expect(phoneSees.participants.find((p) => p.id === guest.id)?.addedByStaff).toBe(true);
    const [audit] = await auditOf(guest.id);
    expect(audit).toMatchObject({
      action: 'session_participant.add_guest',
      actor_type: 'user',
      after: { sessionId: t.sessionId, addedByStaff: true },
    });
    expect(JSON.stringify(audit)).not.toContain('Teta');

    // Staff add a dish for her: accepted at once in a round of its own, heard by the kitchen.
    const eventsMid = (await events(t.sessionId)).length;
    const k = key();
    const added = await staffAdd(t, { ...hummusFor(t, guest.id, 2), note: 'No garlic' }, k);
    expect(added.statusCode, added.body).toBe(201);
    const result = added.json<StaffAddItemResult>();
    expect(result.item).toMatchObject({
      participantId: guest.id,
      status: 'accepted',
      quantity: 2,
      lineTotalMinor: 800,
      note: 'No garlic',
      roundId: result.round.id,
    });
    expect(result.round).toMatchObject({
      number: 1,
      status: 'accepted',
      submittedByParticipantId: guest.id,
    });
    const [sentEvent] = (await events(t.sessionId)).slice(eventsMid);
    expect(sentEvent?.type).toBe('round.submitted');
    expect(sentEvent?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
      realtimeRooms.restaurantKitchen(t.rid),
    ]);
    const [line] = await query<{ added_by_user_id: string | null }>(
      'select added_by_user_id from session_items where id = $1',
      [result.item.id],
    );
    expect(line?.added_by_user_id).not.toBeNull();
    expect((await auditOf(result.item.id))[0]).toMatchObject({
      action: 'session_item.add',
      actor_type: 'user',
      after: { participantId: guest.id, status: 'accepted', hasNote: true },
    });

    // The same key again is the same line, even once the key's record is gone (E12).
    await redis.flushdb();
    const again = await staffAdd(t, { ...hummusFor(t, guest.id, 2), note: 'No garlic' }, k);
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json<StaffAddItemResult>().item.id).toBe(result.item.id);
    expect((await detail(t)).items.filter((item) => item.participantId === guest.id)).toHaveLength(
      1,
    );
  });

  it('checks a staff add like a diner’s, for someone at the table, in staff-entry mode too', async () => {
    const t = await table('add-rules');
    const rami = t.rami.participantId ?? '';
    const noDressing = await staffAdd(t, {
      participantId: rami,
      menuItemId: t.fattoush.id,
      quantity: 1,
      optionIds: [],
    });
    expect(noDressing.statusCode, noDressing.body).toBe(422);
    expect(noDressing.json()).toMatchObject({ code: 'OPTION_RULES' });
    const tooMany = await staffAdd(t, hummusFor(t, rami, 21));
    expect(tooMany.json()).toMatchObject({ code: 'QTY_RANGE' });
    const stranger = await staffAdd(t, hummusFor(t, uuidv7()));
    expect(stranger.statusCode, stranger.body).toBe(409);
    expect(stranger.json()).toMatchObject({ code: 'MOVE_TARGET_INVALID' });

    // A waiter adds too; in staff-entry mode the phone cannot, staff can.
    const entry = await table('staff-entry', 'staff_entry');
    const phoneTry = await call(
      entry.rami,
      'POST',
      `/v1/public/sessions/${entry.sessionId}/items`,
      {
        menuItemId: entry.hummus.id,
        quantity: 1,
      },
    );
    expect(phoneTry.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    const waiter = await member(entry, 'staff');
    const byWaiter = await staffAdd(
      entry,
      hummusFor(entry, entry.rami.participantId ?? ''),
      key(),
      waiter,
    );
    expect(byWaiter.statusCode, byWaiter.body).toBe(201);
    expect((await state(entry, entry.rami)).items.map((item) => item.status)).toEqual(['accepted']);
  });

  it('moves a line, sent or not, to someone else; a shared one takes the new owner into its split', async () => {
    const t = await table('move');
    const rami = t.rami.participantId ?? '';
    const lina = t.lina.participantId ?? '';
    const nour = t.nour.participantId ?? '';
    const { item } = await staffAdded(t, rami);

    const eventsBefore = (await events(t.sessionId)).length;
    const moved = await lineAction(t, item.id, 'move', { toParticipantId: lina });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json<SessionItemResult>().item).toMatchObject({
      participantId: lina,
      status: 'accepted',
    });
    const heard = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard.map((event) => event.type)).toEqual(['item.upserted', 'bill.updated']);
    expect((await state(t, t.nour)).items.find((line) => line.id === item.id)?.participantId).toBe(
      lina,
    );
    expect((await auditOf(item.id)).map((entry) => entry.action)).toEqual([
      'session_item.add',
      'session_item.move',
    ]);

    // Shared between Lina and Rami: moved to Nour, Nour joins the split.
    const shared = await t.client.put(
      `${base(t.rid)}/session-items/${item.id}/shares`,
      {
        shares: [
          { participantId: lina, weight: 1 },
          { participantId: rami, weight: 1 },
        ],
      },
      key(),
    );
    expect(shared.statusCode, shared.body).toBe(200);
    const toNour = await lineAction(t, item.id, 'move', { toParticipantId: nour });
    expect(toNour.statusCode, toNour.body).toBe(200);
    expect(
      toNour
        .json<SessionItemResult>()
        .item.shares.map((share) => share.participantId)
        .sort(),
    ).toEqual([lina, nour, rami].sort());

    // A voided line stays where it is; nobody outside the table can take a line.
    const nowhere = await lineAction(t, item.id, 'move', { toParticipantId: uuidv7() });
    expect(nowhere.json()).toMatchObject({ code: 'MOVE_TARGET_INVALID' });
    const voided = await lineAction(t, item.id, 'void', { reason: 'Wrong table' });
    expect(voided.statusCode, voided.body).toBe(200);
    const late = await lineAction(t, item.id, 'move', { toParticipantId: rami });
    expect(late.statusCode, late.body).toBe(409);
    expect(late.json()).toMatchObject({ code: 'ITEM_NOT_LIVE' });
  });

  it('sets who shares a line, with the owner’s rules, but not at a table of phones on their own', async () => {
    const t = await table('share');
    const rami = t.rami.participantId ?? '';
    const lina = t.lina.participantId ?? '';
    const { item } = await staffAdded(t, rami);
    const url = `${base(t.rid)}/session-items/${item.id}/shares`;
    const withoutOwner = await t.client.put(
      url,
      { shares: [{ participantId: lina, weight: 1 }] },
      key(),
    );
    expect(withoutOwner.statusCode, withoutOwner.body).toBe(422);
    expect(withoutOwner.json()).toMatchObject({ code: 'SHARE_OWNER_REQUIRED' });
    const ok = await t.client.put(
      url,
      {
        shares: [
          { participantId: rami, weight: 2 },
          { participantId: lina, weight: 1 },
        ],
      },
      key(),
    );
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await state(t, t.lina)).items[0]?.shares).toEqual(
      [
        { participantId: rami, weight: 2 },
        { participantId: lina, weight: 1 },
      ].sort((a, b) => a.participantId.localeCompare(b.participantId)),
    );
    expect((await auditOf(item.id)).map((entry) => entry.action)).toContain('session_item.share');

    const solo = await table('share-private', 'diner_with_approval', false);
    const theirs = await staffAdded(solo, solo.rami.participantId ?? '');
    const refused = await solo.client.put(
      `${base(solo.rid)}/session-items/${theirs.item.id}/shares`,
      {
        shares: [
          { participantId: solo.rami.participantId, weight: 1 },
          { participantId: solo.lina.participantId, weight: 1 },
        ],
      },
      key(),
    );
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'GROUP_ORDERING_OFF' });
  });

  it('voids with a reason: a waiter before the kitchen starts, a manager at any time (GO §6)', async () => {
    const t = await table('void');
    const rami = t.rami.participantId ?? '';
    const waiter = await member(t, 'staff');
    const manager = await member(t, 'manager');
    const first = (await staffAdded(t, rami)).item;
    const second = (await staffAdded(t, rami)).item;

    const noReason = await lineAction(t, first.id, 'void', { reason: '  ' }, waiter);
    expect(noReason.statusCode, noReason.body).toBe(400);

    const before = await version(t.sessionId);
    const voided = await lineAction(t, first.id, 'void', { reason: 'Sent by mistake' }, waiter);
    expect(voided.statusCode, voided.body).toBe(200);
    expect(voided.json<SessionItemResult>().item).toMatchObject({
      status: 'voided',
      voidedReason: 'Sent by mistake',
    });
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);
    expect((await state(t, t.rami)).items.find((line) => line.id === first.id)).toMatchObject({
      status: 'voided',
      voidedReason: 'Sent by mistake',
    });
    const [audit] = (await auditOf(first.id)).filter(
      (entry) => entry.action === 'session_item.void',
    );
    expect(audit).toMatchObject({
      actor_type: 'user',
      after: { status: 'voided', reason: 'Sent by mistake' },
    });
    const twice = await lineAction(t, first.id, 'void', { reason: 'Again' }, waiter);
    expect(twice.json()).toMatchObject({ code: 'ITEM_NOT_VOIDABLE' });

    // The kitchen started the second: the waiter is refused, the manager is not.
    await setKitchenStatus(second.id, 'preparing');
    const waiterLate = await lineAction(t, second.id, 'void', { reason: 'Changed mind' }, waiter);
    expect(waiterLate.statusCode, waiterLate.body).toBe(403);
    expect(waiterLate.json()).toMatchObject({ code: 'VOID_NEEDS_MANAGER' });
    const managerLate = await lineAction(t, second.id, 'void', { reason: 'Changed mind' }, manager);
    expect(managerLate.statusCode, managerLate.body).toBe(200);

    // A draft is its owner's to remove, a waiting line is decided on the floor.
    const draft = await add(t, t.lina, 'hummus');
    const notYet = await lineAction(t, draft.id, 'void', { reason: 'x' });
    expect(notYet.json()).toMatchObject({ code: 'ITEM_NOT_VOIDABLE' });
    const kitchen = await member(t, 'kitchen');
    expect((await lineAction(t, draft.id, 'void', { reason: 'x' }, kitchen)).statusCode).toBe(403);
  });

  it('moves the whole table to a free one, never to one that is taken or switched off (E14)', async () => {
    const t = await table('transfer');
    const { item } = await staffAdded(t, t.rami.participantId ?? '');
    const t9 = await t.client.post(`${base(t.rid)}/tables`, { label: '9' }, key());
    expect(t9.statusCode, t9.body).toBe(201);
    const nine = t9.json<DiningTableView>();
    // Someone sits at 9: not free.
    const elsewhere = await phone();
    expect((await join(elsewhere, nine.qrToken, 'Sami')).statusCode).toBe(201);
    const taken = await t.client.post(
      `${base(t.rid)}/sessions/${t.sessionId}/transfer`,
      { tableId: nine.id },
      key(),
    );
    expect(taken.statusCode, taken.body).toBe(409);
    expect(taken.json()).toMatchObject({ code: 'TABLE_NOT_FREE' });
    const off = await t.client.post(`${base(t.rid)}/tables`, { label: '11' }, key());
    const eleven = off.json<DiningTableView>();
    await query('update dining_tables set is_active = false where id = $1', [eleven.id]);
    const inactive = await t.client.post(
      `${base(t.rid)}/sessions/${t.sessionId}/transfer`,
      { tableId: eleven.id },
      key(),
    );
    expect(inactive.json()).toMatchObject({ code: 'TABLE_NOT_FREE' });

    const before = await version(t.sessionId);
    const eventsBefore = (await events(t.sessionId)).length;
    const res = await t.client.post(
      `${base(t.rid)}/sessions/${t.sessionId}/transfer`,
      { tableId: t.t7.id },
      key(),
    );
    expect(res.statusCode, res.body).toBe(200);
    const moved = res.json<TransferSessionResult>();
    expect(moved.table).toEqual({ id: t.t7.id, label: '7' });
    expect(moved.session.version).toBe((before ?? 0) + 1);
    const [heard] = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard?.type).toBe('session.transferred');
    // The kitchen hears it too: its tickets name the table (P4-T10).
    expect(heard?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
      realtimeRooms.restaurantKitchen(t.rid),
    ]);
    expect(heard?.payload).toMatchObject({
      fromTableId: t.t5.id,
      tableId: t.t7.id,
      tableLabel: '7',
    });
    const seen = await detail(t);
    expect(seen.table.label).toBe('7');
    expect(seen.items.map((line) => line.id)).toEqual([item.id]);
    expect(seen.freeTables.map((table) => table.label)).toEqual(['5']);
    // The phones carry on; scanning table 7 now finds the same session, the same person.
    expect((await state(t, t.lina)).items).toHaveLength(1);
    const rescan = await join(t.rami, t.t7.qrToken, 'Rami');
    expect(rescan.statusCode, rescan.body).toBe(200);
    expect(rescan.json<JoinTableResult>().session.id).toBe(t.sessionId);
    const [audit] = (await auditOf(t.sessionId)).filter(
      (entry) => entry.action === 'session.transfer',
    );
    expect(audit).toMatchObject({ actor_type: 'user', after: { tableId: t.t7.id } });
  });

  it('at a table of phones on their own, a staff add reaches only that person’s phone', async () => {
    const t = await table('private-add', 'diner_with_approval', false);
    const lina = t.lina.participantId ?? '';
    const eventsBefore = (await events(t.sessionId)).length;
    const { item } = await staffAdded(t, lina);
    const [heard] = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard?.room).toEqual([
      realtimeRooms.participant(lina),
      realtimeRooms.restaurantStaff(t.rid),
      realtimeRooms.restaurantKitchen(t.rid),
    ]);
    expect((await state(t, t.lina)).items.map((line) => line.id)).toEqual([item.id]);
    expect((await state(t, t.rami)).items).toEqual([]);
    // Moved to Rami, it leaves Lina's phone and reaches Rami's.
    const moved = await lineAction(t, item.id, 'move', { toParticipantId: t.rami.participantId });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((await state(t, t.lina)).items).toEqual([]);
    expect((await state(t, t.rami)).items.map((line) => line.id)).toEqual([item.id]);
  });

  it('keeps the mode a session opened in when the owner changes it; staff add for a staff-entry table (P4-T13, ADR-065)', async () => {
    // Table 5 opened while diners order with staff's approval.
    const t = await table('mode-change');
    const toEntry = await t.client.patch(base(t.rid), { orderingMode: 'staff_entry' }, key());
    expect(toEntry.statusCode, toEntry.body).toBe(200);

    // The live table carries on as it was: its phones add and send, and staff approve.
    expect((await state(t, t.rami)).session.orderingMode).toBe('diner_with_approval');
    const live = await app.inject({ method: 'GET', url: `/v1/public/tables/${t.t5.qrToken}` });
    expect(live.json<PublicTable>().orderingMode).toBe('diner_with_approval');
    await add(t, t.rami, 'hummus');
    const sent = await send(t, t.rami, { mode: 'mine' });
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.json<SendRoundResult>().round.status).toBe('pending_approval');
    const ready = await call(
      t.lina,
      'PATCH',
      `/v1/public/sessions/${t.sessionId}/participants/me`,
      {
        isReady: true,
      },
    );
    expect(ready.statusCode, ready.body).toBe(200);

    // Table 7 opens after the change, in staff-entry: the phone joins to follow its order.
    const free = await app.inject({ method: 'GET', url: `/v1/public/tables/${t.t7.qrToken}` });
    expect(free.json<PublicTable>()).toMatchObject({ orderingMode: 'staff_entry', session: null });
    const sami = await phone();
    const joined = await join(sami, t.t7.qrToken, 'Sami');
    expect(joined.statusCode, joined.body).toBe(201);
    const opened = joined.json<JoinTableResult>().session;
    expect(opened.orderingMode).toBe('staff_entry');
    const entry: Table = { ...t, sessionId: opened.id };
    const samiId = sami.participantId ?? '';

    // The phone adds nothing, is never "ready" and sends nothing.
    const tryAdd = await call(sami, 'POST', `/v1/public/sessions/${entry.sessionId}/items`, {
      menuItemId: t.hummus.id,
      quantity: 1,
    });
    expect(tryAdd.statusCode, tryAdd.body).toBe(409);
    expect(tryAdd.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    const tryReady = await call(
      sami,
      'PATCH',
      `/v1/public/sessions/${entry.sessionId}/participants/me`,
      { isReady: true },
    );
    expect(tryReady.statusCode, tryReady.body).toBe(409);
    expect(tryReady.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    const notReady = await call(
      sami,
      'PATCH',
      `/v1/public/sessions/${entry.sessionId}/participants/me`,
      { isReady: false },
    );
    expect(notReady.statusCode, notReady.body).toBe(200);
    expect(notReady.json<MyParticipant>().participant.isReady).toBe(false);
    const trySend = await send(entry, sami, { mode: 'mine' });
    expect(trySend.statusCode, trySend.body).toBe(409);
    expect(trySend.json()).toMatchObject({ code: 'ORDERING_DISABLED' });

    // A waiter adds a hummus for Sami: accepted at once, to the kitchen, and Sami's phone hears it.
    const eventsBefore = (await events(entry.sessionId)).length;
    const waiter = await member(entry, 'staff');
    const byWaiter = await staffAdd(entry, hummusFor(entry, samiId, 2), key(), waiter);
    expect(byWaiter.statusCode, byWaiter.body).toBe(201);
    const heard = (await events(entry.sessionId)).slice(eventsBefore);
    expect(heard.some((event) => event.room.includes(realtimeRooms.session(entry.sessionId)))).toBe(
      true,
    );
    expect(heard.some((event) => event.room.includes(realtimeRooms.restaurantKitchen(t.rid)))).toBe(
      true,
    );
    const seen = await state(entry, sami);
    expect(seen.items.map((line) => [line.participantId, line.status, line.quantity])).toEqual([
      [samiId, 'accepted', 2],
    ]);

    // The owner switches back: the staff-entry table stays one, table 5 stays as it was.
    const back = await t.client.patch(base(t.rid), { orderingMode: 'diner_direct' }, key());
    expect(back.statusCode, back.body).toBe(200);
    expect((await state(entry, sami)).session.orderingMode).toBe('staff_entry');
    const stillNo = await call(sami, 'POST', `/v1/public/sessions/${entry.sessionId}/items`, {
      menuItemId: t.hummus.id,
      quantity: 1,
    });
    expect(stillNo.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    expect((await state(t, t.nour)).session.orderingMode).toBe('diner_with_approval');
    expect((await detail(entry)).session.orderingMode).toBe('staff_entry');
  });

  it('refuses changes once the table’s session has ended', async () => {
    const t = await table('ended');
    const { item } = await staffAdded(t, t.rami.participantId ?? '');
    await query("update table_sessions set status = 'closed', closed_at = now() where id = $1", [
      t.sessionId,
    ]);
    const res = await lineAction(t, item.id, 'void', { reason: 'Late' });
    expect(res.statusCode, res.body).toBe(410);
    const guest = await t.client.post(
      `${base(t.rid)}/sessions/${t.sessionId}/guests`,
      { displayName: 'Teta' },
      key(),
    );
    expect(guest.statusCode, guest.body).toBe(410);
  });
});
