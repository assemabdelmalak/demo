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
  type SendRoundResult,
  type DecideRoundResult,
  type LiveFloor,
  type PendingLineResult,
  type SessionItemResult,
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
  return `floor-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)('the live floor and staff decisions (P4-T09.a, ADR-064)', () => {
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
    return { client, rid, sessionId, rami, lina, nour, fattoush, hummus, lemon };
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

  async function live(t: Table): Promise<LiveFloor> {
    const res = await t.client.get(`${base(t.rid)}/live`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    return res.json<LiveFloor>();
  }

  const decide = (t: Table, roundId: string, body: Record<string, unknown>, k = key()) =>
    t.client.post(`${base(t.rid)}/rounds/${roundId}/decide`, body, k);

  /** Rami sends a fattoush (two) and a hummus; Lina sends a hummus of her own. */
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
    query<{ action: string; actor_type: string; after: Record<string, unknown> }>(
      'select action, actor_type, after from audit_logs where entity_id = $1 order by created_at',
      [entityId],
    );

  it('shows every table, the live session’s counts and each waiting round with its people and lines', async () => {
    const t = await table('live');
    const empty = await t.client.post(`${base(t.rid)}/tables`, { label: '7' }, key());
    expect(empty.statusCode, empty.body).toBe(201);
    const sent = await twoRounds(t);

    const floor = await live(t);
    expect(floor.tables.map((table) => table.label)).toEqual(['5', '7']);
    const [five, seven] = floor.tables;
    expect(seven?.session).toBeNull();
    expect(five?.session).toMatchObject({
      id: t.sessionId,
      status: 'open',
      groupOrdering: true,
      participantCount: 3,
      waitingCount: 0,
      pendingRoundCount: 2,
      oldestPendingAt: sent.rami.submittedAt,
      openCallCount: 0,
    });
    // Oldest first, each with the table, the people in it and its pending lines.
    expect(floor.pendingRounds.map((pending) => pending.round.id)).toEqual([
      sent.rami.id,
      sent.lina.id,
    ]);
    const [first, second] = floor.pendingRounds;
    expect(first).toMatchObject({
      sessionId: t.sessionId,
      tableLabel: '5',
      groupOrdering: true,
      round: {
        number: 1,
        status: 'pending_approval',
        submittedByParticipantId: t.rami.participantId,
      },
    });
    expect(first?.people.map((person) => person.displayName)).toEqual(['Rami']);
    expect(first?.items.map((item) => [item.id, item.quantity, item.lineTotalMinor])).toEqual([
      [sent.salad.id, 2, 1200],
      [sent.hummus.id, 1, 400],
    ]);
    expect(first?.items.every((item) => item.flags.length === 0)).toBe(true);
    expect(second?.people.map((person) => person.displayName)).toEqual(['Lina']);
  });

  it('accepts a whole round: its lines go to the kitchen, every phone and staff hear it once, audited', async () => {
    const t = await table('accept');
    const sent = await twoRounds(t);
    const before = await version(t.sessionId);
    const eventsBefore = (await events(t.sessionId)).length;

    const res = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: true },
        { itemId: sent.hummus.id, accept: true },
      ],
      kitchenNote: '  Table is in a hurry ',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const decided = res.json<DecideRoundResult>();
    expect(decided.round).toMatchObject({ status: 'accepted', rejectionReason: null });
    expect(decided.round.decidedAt).not.toBeNull();
    expect(decided.items.map((item) => item.status)).toEqual(['accepted', 'accepted']);
    expect(decided.session.version).toBe((before ?? 0) + 1);
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);
    const [row] = await query<{ kitchen_note: string; decided_by_user_id: string | null }>(
      'select kitchen_note, decided_by_user_id from order_rounds where id = $1',
      [sent.rami.id],
    );
    expect(row?.kitchen_note).toBe('Table is in a hurry');
    expect(row?.decided_by_user_id).not.toBeNull();

    const heard = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard.map((event) => event.type)).toEqual(['round.decided', 'bill.updated']);
    expect(heard[0]?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
      realtimeRooms.restaurantKitchen(t.rid),
    ]);
    expect(heard[0]?.payload).toMatchObject({ sessionVersion: (before ?? 0) + 1 });

    // Every phone at the table reads it; Lina's round still waits.
    const seen = await state(t, t.nour);
    expect(seen.rounds.find((round) => round.id === sent.rami.id)?.status).toBe('accepted');
    expect(seen.items.find((item) => item.id === sent.salad.id)?.status).toBe('accepted');
    const floor = await live(t);
    expect(floor.pendingRounds.map((pending) => pending.round.id)).toEqual([sent.lina.id]);
    expect(floor.tables[0]?.session?.pendingRoundCount).toBe(1);

    const [audit] = await auditOf(sent.rami.id).then((rows) =>
      rows.filter((entry) => entry.action === 'order_round.decide'),
    );
    expect(audit).toMatchObject({
      actor_type: 'user',
      after: {
        number: 1,
        status: 'accepted',
        acceptedItemIds: [sent.salad.id, sent.hummus.id],
        rejected: [],
        kitchenNote: 'Table is in a hurry',
      },
    });

    // A second decision on the same round is refused; the same key replays the answer.
    const again = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: false, reason: 'Too late' },
        { itemId: sent.hummus.id, accept: true },
      ],
    });
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toMatchObject({ code: 'ROUND_ALREADY_DECIDED' });
  });

  it('accepts some lines and turns one down with its own reason, which the phone shows (E7)', async () => {
    const t = await table('partial');
    const sent = await twoRounds(t);
    const k = key();
    const body = {
      decisions: [
        { itemId: sent.salad.id, accept: false, reason: '  Out of fresh parsley tonight ' },
        { itemId: sent.hummus.id, accept: true },
      ],
    };
    const res = await decide(t, sent.rami.id, body, k);
    expect(res.statusCode, res.body).toBe(200);
    const decided = res.json<DecideRoundResult>();
    expect(decided.round).toMatchObject({ status: 'partially_accepted', rejectionReason: null });
    const [salad, hummus] = decided.items;
    expect(salad).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Out of fresh parsley tonight',
    });
    expect(hummus).toMatchObject({ status: 'accepted', rejectionReason: null });

    // A retry of the same request (E11) answers the same, and nothing changes twice.
    const replay = await decide(t, sent.rami.id, body, k);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json<DecideRoundResult>().round.id).toBe(sent.rami.id);
    expect(
      (await events(t.sessionId)).filter((event) => event.type === 'round.decided'),
    ).toHaveLength(1);

    const seen = await state(t, t.rami);
    expect(seen.items.find((item) => item.id === sent.salad.id)).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Out of fresh parsley tonight',
    });
    const [audit] = (await auditOf(sent.rami.id)).filter(
      (entry) => entry.action === 'order_round.decide',
    );
    expect(audit?.after).toMatchObject({
      status: 'partially_accepted',
      acceptedItemIds: [sent.hummus.id],
      rejected: [{ itemId: sent.salad.id, reason: 'Out of fresh parsley tonight' }],
    });
  });

  it('turns a whole round down with one reason, kept on the round, and the kitchen hears nothing', async () => {
    const t = await table('reject');
    const sent = await twoRounds(t);
    const eventsBefore = (await events(t.sessionId)).length;
    const res = await decide(t, sent.lina.id, {
      decisions: [{ itemId: sent.linas.id, accept: false, reason: 'Kitchen is closing' }],
      kitchenNote: 'ignored when nothing goes to the kitchen',
    });
    expect(res.statusCode, res.body).toBe(200);
    const decided = res.json<DecideRoundResult>();
    expect(decided.round).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Kitchen is closing',
    });
    expect(decided.items[0]).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Kitchen is closing',
    });
    const [heard] = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard?.room).toEqual([
      realtimeRooms.session(t.sessionId),
      realtimeRooms.restaurantStaff(t.rid),
    ]);
    const [row] = await query<{ kitchen_note: string | null }>(
      'select kitchen_note from order_rounds where id = $1',
      [sent.lina.id],
    );
    expect(row?.kitchen_note).toBeNull();
  });

  it('refuses a decision without a reason, or one that does not name exactly the pending lines', async () => {
    const t = await table('refusals');
    const sent = await twoRounds(t);
    const noReason = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: false },
        { itemId: sent.hummus.id, accept: true },
      ],
    });
    expect(noReason.statusCode, noReason.body).toBe(400);
    const blank = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: false, reason: '   ' },
        { itemId: sent.hummus.id, accept: true },
      ],
    });
    expect(blank.statusCode, blank.body).toBe(400);
    const twice = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: true },
        { itemId: sent.salad.id, accept: true },
      ],
    });
    expect(twice.statusCode, twice.body).toBe(400);
    const some = await decide(t, sent.rami.id, {
      decisions: [{ itemId: sent.salad.id, accept: true }],
    });
    expect(some.statusCode, some.body).toBe(409);
    expect(some.json()).toMatchObject({
      code: 'ROUND_OUT_OF_DATE',
      itemIds: [sent.salad.id, sent.hummus.id],
    });
    const other = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: true },
        { itemId: sent.linas.id, accept: true },
      ],
    });
    expect(other.statusCode, other.body).toBe(409);
    expect(other.json()).toMatchObject({ code: 'ROUND_OUT_OF_DATE' });
    // Another restaurant's staff cannot see the round at all.
    const elsewhere = await table('refusals-elsewhere');
    const stranger = await elsewhere.client.post(
      `${base(elsewhere.rid)}/rounds/${sent.rami.id}/decide`,
      { decisions: [{ itemId: sent.salad.id, accept: true }] },
      key(),
    );
    expect(stranger.statusCode, stranger.body).toBe(404);
    expect((await live(t)).pendingRounds).toHaveLength(2);
    expect((await lineStatus(sent.salad.id))?.status).toBe('pending_approval');
  });

  it('flags a waiting line whose dish was switched off (86) for staff', async () => {
    const t = await table('eighty-six');
    const sent = await twoRounds(t);
    const off = await t.client.post(
      `${base(t.rid)}/items/bulk`,
      { ids: [t.hummus.id], action: '86' },
      key(),
    );
    expect(off.statusCode, off.body).toBe(200);
    const floor = await live(t);
    const flags = floor.pendingRounds.flatMap((pending) =>
      pending.items.map((item) => [item.id, item.flags] as const),
    );
    expect(flags).toEqual([
      [sent.salad.id, []],
      [sent.hummus.id, ['unavailable']],
      [sent.linas.id, ['unavailable']],
    ]);
    // Staff can still accept it (the dish may be on its way already) or turn it down.
    const res = await decide(t, sent.lina.id, {
      decisions: [{ itemId: sent.linas.id, accept: false, reason: 'Sold out' }],
    });
    expect(res.statusCode, res.body).toBe(200);
  });

  it('changes a waiting line’s quantity and takes a line off, but never the round’s last', async () => {
    const t = await table('lines');
    const sent = await twoRounds(t);
    const before = await version(t.sessionId);
    const eventsBefore = (await events(t.sessionId)).length;
    const changed = await t.client.patch(
      `${base(t.rid)}/session-items/${sent.salad.id}`,
      { quantity: 3 },
      key(),
    );
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<PendingLineResult>().item).toMatchObject({
      quantity: 3,
      unitPriceMinor: 600,
      lineTotalMinor: 1800,
      status: 'pending_approval',
    });
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);
    const tooMany = await t.client.patch(
      `${base(t.rid)}/session-items/${sent.salad.id}`,
      { quantity: 21 },
      key(),
    );
    expect(tooMany.statusCode, tooMany.body).toBe(400);

    const removed = await t.client.post(
      `${base(t.rid)}/session-items/${sent.hummus.id}/remove`,
      undefined,
      key(),
    );
    expect(removed.statusCode, removed.body).toBe(200);
    expect((await lineStatus(sent.hummus.id))?.status).toBe('removed');
    const heard = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard.map((event) => event.type)).toEqual(['item.upserted', 'item.removed']);
    expect((await state(t, t.rami)).items.map((item) => item.id)).not.toContain(sent.hummus.id);
    const floor = await live(t);
    expect(floor.pendingRounds[0]?.items.map((item) => item.id)).toEqual([sent.salad.id]);

    const last = await t.client.post(
      `${base(t.rid)}/session-items/${sent.salad.id}/remove`,
      undefined,
      key(),
    );
    expect(last.statusCode, last.body).toBe(409);
    expect(last.json()).toMatchObject({ code: 'ROUND_LAST_LINE' });

    // The decision now names the one line left; a decided line can no longer change.
    const res = await decide(t, sent.rami.id, {
      decisions: [{ itemId: sent.salad.id, accept: true }],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<DecideRoundResult>().items.map((item) => item.id)).toEqual([sent.salad.id]);
    const late = await t.client.patch(
      `${base(t.rid)}/session-items/${sent.salad.id}`,
      { quantity: 1 },
      key(),
    );
    expect(late.statusCode, late.body).toBe(409);
    expect(late.json()).toMatchObject({ code: 'ITEM_NOT_PENDING' });
    // A draft is the diner's, not the floor's.
    const draft = await add(t, t.nour, 'hummus');
    const notSent = await t.client.post(
      `${base(t.rid)}/session-items/${draft.id}/remove`,
      undefined,
      key(),
    );
    expect(notSent.statusCode, notSent.body).toBe(409);

    const actions = [...(await auditOf(sent.salad.id)), ...(await auditOf(sent.hummus.id))]
      .filter((entry) => entry.actor_type === 'user')
      .map((entry) => [entry.action, entry.actor_type]);
    expect(actions).toEqual([
      ['session_item.update', 'user'],
      ['session_item.remove', 'user'],
    ]);
  });

  it('at a table of phones on their own, tells only the sender of the decision (ADR-067)', async () => {
    const t = await table('private', 'diner_with_approval', false);
    const salad = await add(t, t.rami, 'fattoush');
    const sentRes = await send(t, t.rami, { mode: 'mine' });
    expect(sentRes.statusCode, sentRes.body).toBe(201);
    const round = sentRes.json<SendRoundResult>().round;
    const linas = await add(t, t.lina, 'hummus');
    expect((await send(t, t.lina, { mode: 'mine' })).statusCode).toBe(201);

    const floor = await live(t);
    expect(floor.pendingRounds.map((pending) => pending.people.map((p) => p.displayName))).toEqual([
      ['Rami'],
      ['Lina'],
    ]);
    expect(floor.pendingRounds.every((pending) => !pending.groupOrdering)).toBe(true);

    const eventsBefore = (await events(t.sessionId)).length;
    const res = await decide(t, round.id, {
      decisions: [{ itemId: salad.id, accept: false, reason: 'No more fattoush' }],
    });
    expect(res.statusCode, res.body).toBe(200);
    const [heard] = (await events(t.sessionId)).slice(eventsBefore);
    expect(heard?.type).toBe('round.decided');
    expect(heard?.room).toEqual([
      realtimeRooms.participant(t.rami.participantId ?? ''),
      realtimeRooms.restaurantStaff(t.rid),
    ]);
    expect((await state(t, t.rami)).items[0]).toMatchObject({
      id: salad.id,
      rejectionReason: 'No more fattoush',
    });
    expect((await state(t, t.lina)).items.map((item) => item.id)).toEqual([linas.id]);
  });

  it('refuses decisions once the table’s session has ended', async () => {
    const t = await table('closed');
    const sent = await twoRounds(t);
    await query("update table_sessions set status = 'closed', closed_at = now() where id = $1", [
      t.sessionId,
    ]);
    const res = await decide(t, sent.rami.id, {
      decisions: [
        { itemId: sent.salad.id, accept: true },
        { itemId: sent.hummus.id, accept: true },
      ],
    });
    expect(res.statusCode, res.body).toBe(410);
    expect(res.json()).toMatchObject({ code: 'SESSION_CLOSED' });
    const floor = await live(t);
    expect(floor.tables[0]?.session).toBeNull();
    expect(floor.pendingRounds).toEqual([]);
  });
});
