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
  type RoundPriceChange,
  type SendRoundResult,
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
  return `rounds-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)('sending rounds (P4-T08.a, ADR-063)', () => {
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

  async function ready(t: Table, who: Phone) {
    const res = await call(who, 'PATCH', `/v1/public/sessions/${t.sessionId}/participants/me`, {
      isReady: true,
    });
    expect(res.statusCode, res.body).toBe(200);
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
  const forgetSendLimits = async () => {
    const keys = await redis.keys('rl:rounds:*');
    if (keys.length > 0) await redis.del(...keys);
  };
  beforeEach(forgetSendLimits);

  it('sends only the sender’s own drafts, numbered, for staff to approve, and tells the table once', async () => {
    const t = await table('mine');
    const salad = await add(t, t.rami, 'fattoush', 2);
    const shared = await add(t, t.rami, 'hummus');
    const shareRes = await call(
      t.rami,
      'PUT',
      `/v1/public/sessions/${t.sessionId}/items/${shared.id}/shares`,
      {
        shares: [
          { participantId: t.rami.participantId, weight: 1 },
          { participantId: t.lina.participantId, weight: 1 },
        ],
      },
    );
    expect(shareRes.statusCode, shareRes.body).toBe(200);
    const linas = await add(t, t.lina, 'hummus');
    await ready(t, t.rami);
    const before = await version(t.sessionId);

    const res = await send(t, t.rami, { mode: 'mine' });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const sent = res.json<SendRoundResult>();
    expect(sent.round).toMatchObject({
      number: 1,
      status: 'pending_approval',
      decidedAt: null,
      rejectionReason: null,
    });
    // The shared hummus goes with its owner; Lina's own drafts stay hers to send.
    expect(sent.items.map((item) => item.id)).toEqual([salad.id, shared.id]);
    expect(sent.items.every((item) => item.status === 'pending_approval')).toBe(true);
    expect(sent.items.every((item) => item.roundId === sent.round.id)).toBe(true);
    expect(sent.items[1]?.shares).toHaveLength(2);
    expect(sent.items[0]?.lineTotalMinor).toBe(1200);
    expect(await lineStatus(linas.id)).toEqual({ status: 'draft', round_id: null });
    expect(sent.session.version).toBe((before ?? 0) + 1);
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);

    // One version: the round to the table and the staff (not the kitchen yet), and Rami is no
    // longer ready, since what he was ready with went.
    const all = await events(t.sessionId);
    const latest = all.filter((e) => e.payload.sessionVersion === sent.session.version);
    expect(latest.map((e) => e.type)).toEqual(['round.submitted', 'participant.updated']);
    const [submitted] = latest;
    expect(submitted?.room).toEqual([`session:${t.sessionId}`, `restaurant:${t.rid}:staff`]);
    expect(submitted?.payload).toMatchObject({
      round: { id: sent.round.id, number: 1 },
      items: [{ id: salad.id }, { id: shared.id }],
    });
    expect(latest[1]?.payload).toMatchObject({
      participant: { id: t.rami.participantId, isReady: false },
    });

    // Audited, with the lines and the subtotal but no notes.
    const [audit] = await query<{
      action: string;
      actor_type: string;
      after: Record<string, unknown>;
    }>(`select action, actor_type, after from audit_logs where entity_id = $1`, [sent.round.id]);
    expect(audit).toMatchObject({
      action: 'order_round.submit',
      actor_type: 'diner',
      after: { number: 1, status: 'pending_approval', mode: 'mine', subtotalMinor: 1600 },
    });

    // The phone's state shows the round and the lines' new status; a second send is round 2.
    const read = await state(t, t.lina);
    expect(read.rounds).toEqual([sent.round]);
    expect(read.items.find((item) => item.id === salad.id)?.status).toBe('pending_approval');
    await forgetSendLimits();
    const linaSends = await send(t, t.lina, { mode: 'mine' });
    expect(linaSends.statusCode, linaSends.body).toBe(201);
    expect(linaSends.json<SendRoundResult>().round.number).toBe(2);
    expect(linaSends.json<SendRoundResult>().items.map((item) => item.id)).toEqual([linas.id]);
  });

  it('lets only the host send everyone’s ready drafts, and never someone not ready', async () => {
    const t = await table('ready');
    const ramis = await add(t, t.rami, 'hummus');
    const linas = await add(t, t.lina, 'fattoush');
    const nours = await add(t, t.nour, 'hummus');

    const notHost = await send(t, t.lina, { mode: 'all_ready' });
    expect(notHost.statusCode, notHost.body).toBe(403);
    expect(notHost.json()).toMatchObject({ code: 'HOST_ONLY' });

    // Nobody is ready: nothing to send, not even the host's own drafts.
    const nobody = await send(t, t.rami, { mode: 'all_ready' });
    expect(nobody.statusCode, nobody.body).toBe(409);
    expect(nobody.json()).toMatchObject({ code: 'NOTHING_TO_SEND' });

    await ready(t, t.lina);
    const res = await send(t, t.rami, { mode: 'all_ready' });
    expect(res.statusCode, res.body).toBe(201);
    const sent = res.json<SendRoundResult>();
    expect(sent.items.map((item) => item.id)).toEqual([linas.id]);
    expect(await lineStatus(ramis.id)).toEqual({ status: 'draft', round_id: null });
    expect(await lineStatus(nours.id)).toEqual({ status: 'draft', round_id: null });
    const people = (await state(t, t.rami)).participants;
    expect(people.find((p) => p.id === t.lina.participantId)?.isReady).toBe(false);

    // Lina adds more: they wait for her next "I'm ready".
    await add(t, t.lina, 'hummus');
    await forgetSendLimits();
    const again = await send(t, t.rami, { mode: 'all_ready' });
    expect(again.json()).toMatchObject({ code: 'NOTHING_TO_SEND' });
  });

  it('returns the same round for a resent send, even once the key’s record is gone (E11)', async () => {
    const t = await table('retry');
    await add(t, t.rami, 'hummus');
    const sameKey = uuidv7();
    const first = await send(t, t.rami, { mode: 'mine' }, sameKey);
    expect(first.statusCode, first.body).toBe(201);
    const again = await send(t, t.rami, { mode: 'mine' }, sameKey);
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json<SendRoundResult>().round.id).toBe(first.json<SendRoundResult>().round.id);

    const stored = await redis.keys(`idem:*${sameKey}`);
    expect(stored.length).toBeGreaterThan(0);
    await redis.del(...stored);
    // Even inside the 10-second limit: a retry is not a second send.
    const late = await send(t, t.rami, { mode: 'mine' }, sameKey);
    expect(late.statusCode, late.body).toBe(201);
    expect(late.json<SendRoundResult>().round.id).toBe(first.json<SendRoundResult>().round.id);

    expect(
      await query('select id from order_rounds where session_id = $1', [t.sessionId]),
    ).toHaveLength(1);
    expect((await events(t.sessionId)).filter((e) => e.type === 'round.submitted')).toHaveLength(1);
  });

  it('sends once per person every 10 seconds, and refuses an empty send', async () => {
    const t = await table('limit');
    const empty = await send(t, t.rami, { mode: 'mine' });
    expect(empty.statusCode, empty.body).toBe(409);
    expect(empty.json()).toMatchObject({ code: 'NOTHING_TO_SEND' });

    await add(t, t.rami, 'hummus');
    // The refused empty send did not use up the limit.
    expect((await send(t, t.rami, { mode: 'mine' })).statusCode).toBe(201);
    const more = await add(t, t.rami, 'fattoush');
    const tooSoon = await send(t, t.rami, { mode: 'mine' });
    expect(tooSoon.statusCode, tooSoon.body).toBe(429);
    expect(tooSoon.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);
    expect(await lineStatus(more.id)).toEqual({ status: 'draft', round_id: null });
    // Someone else at the table is not held back by Rami's send.
    await add(t, t.lina, 'hummus');
    expect((await send(t, t.lina, { mode: 'mine' })).statusCode).toBe(201);
  });

  it('blocks a send with a dish switched off, naming the line (E5)', async () => {
    const t = await table('86');
    const hummus = await add(t, t.rami, 'hummus');
    const salad = await add(t, t.rami, 'fattoush');
    const off = await t.client.patch(
      `${base(t.rid)}/items/${t.hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(off.statusCode, off.body).toBe(200);
    const before = await version(t.sessionId);

    const res = await send(t, t.rami, { mode: 'mine' });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'ITEM_UNAVAILABLE',
      itemIds: [hummus.id],
      items: [{ itemId: hummus.id, code: 'ITEM_UNAVAILABLE' }],
    });
    // Nothing went, not even the salad that is still available.
    expect(await lineStatus(salad.id)).toEqual({ status: 'draft', round_id: null });
    expect(await version(t.sessionId)).toBe(before);

    // Rami takes the hummus off: the rest goes.
    const removed = await call(
      t.rami,
      'DELETE',
      `/v1/public/sessions/${t.sessionId}/items/${hummus.id}`,
    );
    expect(removed.statusCode, removed.body).toBe(200);
    const ok = await send(t, t.rami, { mode: 'mine' });
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json<SendRoundResult>().items.map((item) => item.id)).toEqual([salad.id]);
  });

  it('re-prices a line whose price changed, and sends it only once the new price is confirmed (E6)', async () => {
    const t = await table('price');
    const salad = await add(t, t.rami, 'fattoush', 2);
    const hummus = await add(t, t.rami, 'hummus');
    const raise = await t.client.patch(
      `${base(t.rid)}/items/${t.fattoush.id}`,
      { basePriceMinor: 650 },
      key(),
    );
    expect(raise.statusCode, raise.body).toBe(200);
    // Not on the menu diners see until it is published.
    expect((await send(t, t.lina, { mode: 'mine' })).json()).toMatchObject({
      code: 'NOTHING_TO_SEND',
    });
    await publish(t.client, t.rid);
    const before = await version(t.sessionId);

    const first = await send(t, t.rami, { mode: 'mine' });
    expect(first.statusCode, first.body).toBe(409);
    const problem = first.json<{
      code: string;
      changes: RoundPriceChange[];
      sessionVersion: number;
    }>();
    expect(problem.code).toBe('PRICE_CHANGED');
    expect(problem.changes).toEqual([
      {
        itemId: salad.id,
        participantId: t.rami.participantId,
        name: { en: 'Fattoush', ar: 'فتوش' },
        fromMinor: 1200,
        toMinor: 1300,
      },
    ]);
    // The line now holds the new price, flagged, and every phone heard it.
    expect(problem.sessionVersion).toBe((before ?? 0) + 1);
    const read = await state(t, t.lina);
    expect(read.items.find((item) => item.id === salad.id)).toMatchObject({
      status: 'draft',
      unitPriceMinor: 650,
      lineTotalMinor: 1300,
      priceChangedFromMinor: 1200,
      flags: ['price_changed'],
    });
    expect(read.items.find((item) => item.id === hummus.id)?.flags).toEqual([]);
    const heard = (await events(t.sessionId)).filter(
      (e) => e.payload.sessionVersion === problem.sessionVersion,
    );
    expect(heard.map((e) => e.type)).toEqual(['item.upserted']);

    // Sent again without confirming: still asked, nothing changes.
    const unconfirmed = await send(t, t.rami, { mode: 'mine' });
    expect(unconfirmed.statusCode, unconfirmed.body).toBe(409);
    expect(unconfirmed.json()).toMatchObject({
      code: 'PRICE_CHANGED',
      changes: [{ itemId: salad.id, fromMinor: 1200, toMinor: 1300 }],
    });
    expect(await version(t.sessionId)).toBe(problem.sessionVersion);

    // The price moves again before Rami confirms: asked again, from what he last confirmed.
    const again = await t.client.patch(
      `${base(t.rid)}/items/${t.fattoush.id}`,
      { basePriceMinor: 700 },
      key(),
    );
    expect(again.statusCode, again.body).toBe(200);
    await publish(t.client, t.rid);
    const moved = await send(t, t.rami, { mode: 'mine', confirmPriceChanges: true });
    expect(moved.statusCode, moved.body).toBe(409);
    expect(moved.json()).toMatchObject({
      code: 'PRICE_CHANGED',
      changes: [{ itemId: salad.id, fromMinor: 1200, toMinor: 1400 }],
    });

    const confirmed = await send(t, t.rami, { mode: 'mine', confirmPriceChanges: true });
    expect(confirmed.statusCode, confirmed.body).toBe(201);
    const sent = confirmed.json<SendRoundResult>();
    expect(sent.items.find((item) => item.id === salad.id)).toMatchObject({
      status: 'pending_approval',
      lineTotalMinor: 1400,
      priceChangedFromMinor: null,
      flags: [],
    });
  });

  it('clears a pending price change when the person edits the line', async () => {
    const t = await table('edit');
    const salad = await add(t, t.rami, 'fattoush');
    await t.client.patch(`${base(t.rid)}/items/${t.fattoush.id}`, { basePriceMinor: 650 }, key());
    await publish(t.client, t.rid);
    expect((await send(t, t.rami, { mode: 'mine' })).json()).toMatchObject({
      code: 'PRICE_CHANGED',
    });
    const edited = await call(
      t.rami,
      'PATCH',
      `/v1/public/sessions/${t.sessionId}/items/${salad.id}`,
      { quantity: 2 },
    );
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json<SessionItemResult>().item).toMatchObject({
      lineTotalMinor: 1300,
      priceChangedFromMinor: null,
      flags: [],
    });
    expect((await send(t, t.rami, { mode: 'mine' })).statusCode).toBe(201);
  });

  it('sends straight to the kitchen in `diner_direct`', async () => {
    const t = await table('direct', 'diner_direct');
    await add(t, t.rami, 'hummus');
    const res = await send(t, t.rami, { mode: 'mine' });
    expect(res.statusCode, res.body).toBe(201);
    const sent = res.json<SendRoundResult>();
    expect(sent.round.status).toBe('accepted');
    expect(sent.round.decidedAt).not.toBeNull();
    expect(sent.items.every((item) => item.status === 'accepted')).toBe(true);
    const [submitted] = (await events(t.sessionId)).filter((e) => e.type === 'round.submitted');
    expect(submitted?.room).toEqual([
      `session:${t.sessionId}`,
      `restaurant:${t.rid}:staff`,
      `restaurant:${t.rid}:kitchen`,
    ]);
  });

  it('lets no diner send in `staff_entry`, once ordering is off, or once the bill is asked for', async () => {
    const t = await table('modes');
    const line = await add(t, t.rami, 'hummus');

    // Staff take the order at this table (the mode a session keeps from when it opened).
    await query(`update table_sessions set ordering_mode_snapshot = 'staff_entry' where id = $1`, [
      t.sessionId,
    ]);
    const staffEntry = await send(t, t.rami, { mode: 'mine' });
    expect(staffEntry.statusCode, staffEntry.body).toBe(409);
    expect(staffEntry.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    await query(
      `update table_sessions set ordering_mode_snapshot = 'diner_with_approval' where id = $1`,
      [t.sessionId],
    );

    const off = await t.client.patch(base(t.rid), { orderingMode: 'browse_only' }, key());
    expect(off.statusCode, off.body).toBe(200);
    expect((await send(t, t.rami, { mode: 'mine' })).json()).toMatchObject({
      code: 'ORDERING_DISABLED',
    });
    const on = await t.client.patch(base(t.rid), { orderingMode: 'diner_with_approval' }, key());
    expect(on.statusCode, on.body).toBe(200);

    await query(`update table_sessions set status = 'bill_requested' where id = $1`, [t.sessionId]);
    expect((await send(t, t.rami, { mode: 'mine' })).json()).toMatchObject({
      code: 'SESSION_NOT_OPEN',
    });
    await query(`update table_sessions set status = 'closed', closed_at = now() where id = $1`, [
      t.sessionId,
    ]);
    const closed = await send(t, t.rami, { mode: 'mine' });
    expect(closed.statusCode, closed.body).toBe(410);
    expect(await lineStatus(line.id)).toEqual({ status: 'draft', round_id: null });
    expect(await query('select id from order_rounds where session_id = $1', [t.sessionId])).toEqual(
      [],
    );
  });

  it('numbers concurrent sends at one table one after the other', async () => {
    const t = await table('race');
    await add(t, t.rami, 'hummus');
    await add(t, t.lina, 'hummus');
    await add(t, t.nour, 'fattoush');
    const results = await Promise.all(
      [t.rami, t.lina, t.nour].map((who) => send(t, who, { mode: 'mine' })),
    );
    for (const res of results) expect(res.statusCode, res.body).toBe(201);
    expect(results.map((res) => res.json<SendRoundResult>().round.number).sort()).toEqual([
      1, 2, 3,
    ]);
  });

  describe('each phone on its own: group ordering off (P4-T08.c, ADR-067)', () => {
    const sessionUrl = (t: Table) => `/v1/public/sessions/${t.sessionId}`;

    it('opens a table with no host and no lock, and keeps that for the whole session', async () => {
      const t = await table('solo-open', 'diner_with_approval', false);
      const read = await state(t, t.rami);
      expect(read.session).toMatchObject({
        groupOrdering: false,
        hostParticipantId: null,
        isLocked: false,
      });
      const roles = await query<{ role: string }>(
        'select role from session_participants where session_id = $1',
        [t.sessionId],
      );
      expect(roles.map((row) => row.role)).toEqual(['guest', 'guest', 'guest']);

      // Turning group ordering on changes the next session, not this one (as the mode does).
      const on = await t.client.patch(base(t.rid), { groupOrderingEnabled: true }, key());
      expect(on.statusCode, on.body).toBe(200);
      expect((await state(t, t.lina)).session.groupOrdering).toBe(false);
    });

    it('shows each phone only its own person, lines and rounds, and tells only that phone', async () => {
      const t = await table('solo-private', 'diner_with_approval', false);
      const ramis = await add(t, t.rami, 'fattoush', 2);
      const linas = await add(t, t.lina, 'hummus');

      const rami = await state(t, t.rami);
      expect(rami.participants.map((person) => person.id)).toEqual([t.rami.participantId]);
      expect(rami.items.map((item) => item.id)).toEqual([ramis.id]);
      const lina = await state(t, t.lina);
      expect(lina.participants.map((person) => person.id)).toEqual([t.lina.participantId]);
      expect(lina.items.map((item) => item.id)).toEqual([linas.id]);
      const nour = await state(t, t.nour);
      expect(nour.items).toEqual([]);
      // Everyone reads the same version: the other phones re-read on the gap and learn nothing.
      expect(new Set([rami.session.version, lina.session.version, nour.session.version]).size).toBe(
        1,
      );

      // Nothing of one person's ever goes to the session's room: their own room and staff only.
      const all = await events(t.sessionId);
      const personal = all.filter((e) => e.type !== 'session.opened');
      expect(personal.length).toBeGreaterThan(0);
      for (const event of personal) {
        expect(event.room, event.type).not.toContain(realtimeRooms.session(t.sessionId));
      }
      const roomsOf = (itemId: string) =>
        all.find(
          (e) =>
            e.type === 'item.upserted' &&
            (e.payload.item as { id: string } | undefined)?.id === itemId,
        )?.room;
      expect(roomsOf(ramis.id)).toEqual([
        realtimeRooms.participant(t.rami.participantId ?? ''),
        realtimeRooms.restaurantStaff(t.rid),
      ]);
      expect(roomsOf(linas.id)).toEqual([
        realtimeRooms.participant(t.lina.participantId ?? ''),
        realtimeRooms.restaurantStaff(t.rid),
      ]);

      // Taking a line off tells only its owner, too.
      const removed = await call(t.lina, 'DELETE', `${sessionUrl(t)}/items/${linas.id}`);
      expect(removed.statusCode, removed.body).toBe(200);
      const gone = (await events(t.sessionId)).find((e) => e.type === 'item.removed');
      expect(gone?.room).toEqual([
        realtimeRooms.participant(t.lina.participantId ?? ''),
        realtimeRooms.restaurantStaff(t.rid),
      ]);

      // Someone else's line cannot be read, changed or taken off by guessing its ID.
      const touch = await call(t.lina, 'DELETE', `${sessionUrl(t)}/items/${ramis.id}`);
      expect(touch.statusCode, touch.body).toBe(403);
    });

    it('gives staff two separate orders for the table, each with its sender', async () => {
      const t = await table('solo-send', 'diner_with_approval', false);
      const ramis = await add(t, t.rami, 'fattoush');
      const linas = await add(t, t.lina, 'hummus', 2);

      const first = await send(t, t.rami, { mode: 'mine' });
      expect(first.statusCode, first.body).toBe(201);
      const second = await send(t, t.lina, { mode: 'mine' });
      expect(second.statusCode, second.body).toBe(201);
      const a = first.json<SendRoundResult>();
      const b = second.json<SendRoundResult>();
      expect(a.round).toMatchObject({ number: 1, submittedByParticipantId: t.rami.participantId });
      expect(b.round).toMatchObject({ number: 2, submittedByParticipantId: t.lina.participantId });
      expect(a.items.map((item) => item.id)).toEqual([ramis.id]);
      expect(b.items.map((item) => item.id)).toEqual([linas.id]);

      // Staff hear both rounds of the same session (so the same table); each phone hears its own.
      const submitted = (await events(t.sessionId)).filter((e) => e.type === 'round.submitted');
      expect(submitted).toHaveLength(2);
      expect(submitted.map((e) => e.room)).toEqual([
        [
          realtimeRooms.participant(t.rami.participantId ?? ''),
          realtimeRooms.restaurantStaff(t.rid),
        ],
        [
          realtimeRooms.participant(t.lina.participantId ?? ''),
          realtimeRooms.restaurantStaff(t.rid),
        ],
      ]);
      const tables = await query<{ table_id: string }>(
        'select s.table_id from order_rounds r join table_sessions s on s.id = r.session_id where r.session_id = $1',
        [t.sessionId],
      );
      expect(new Set(tables.map((row) => row.table_id)).size).toBe(1);

      // Each phone's state holds its own round only.
      expect((await state(t, t.rami)).rounds.map((round) => round.id)).toEqual([a.round.id]);
      expect((await state(t, t.lina)).rounds.map((round) => round.id)).toEqual([b.round.id]);
      expect((await state(t, t.nour)).rounds).toEqual([]);
    });

    it('refuses every group action with `409 GROUP_ORDERING_OFF`', async () => {
      const t = await table('solo-refuse', 'diner_with_approval', false);
      const line = await add(t, t.rami, 'hummus');
      const refusals = [
        await call(t.rami, 'PUT', `${sessionUrl(t)}/items/${line.id}/shares`, {
          shares: [
            { participantId: t.rami.participantId, weight: 1 },
            { participantId: t.lina.participantId, weight: 1 },
          ],
        }),
        await call(t.rami, 'POST', `${sessionUrl(t)}/items/${line.id}/move`, {
          toParticipantId: t.lina.participantId,
        }),
        await call(t.rami, 'PATCH', `${sessionUrl(t)}/participants/me`, { isReady: true }),
        await call(t.rami, 'POST', `${sessionUrl(t)}/lock`),
        await send(t, t.rami, { mode: 'all_ready' }),
      ];
      for (const res of refusals) {
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json<{ code: string }>().code).toBe('GROUP_ORDERING_OFF');
      }
      // Nothing changed: the line is still Rami's alone, a draft, and nobody is ready.
      expect(await lineStatus(line.id)).toEqual({ status: 'draft', round_id: null });
      const owners = await query<{ participant_id: string }>(
        'select participant_id from session_items where id = $1',
        [line.id],
      );
      expect(owners[0]?.participant_id).toBe(t.rami.participantId);
      const shares = await query('select 1 from session_item_shares where session_item_id = $1', [
        line.id,
      ]);
      expect(shares).toHaveLength(0);
      // Other changes of one's own still work: a new name, and saying "not ready".
      const renamed = await call(t.rami, 'PATCH', `${sessionUrl(t)}/participants/me`, {
        displayName: 'Rami K',
        isReady: false,
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
    });
  });
});
