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
  applySessionEvent,
  BILL_READS_PER_MINUTE,
  type BillUpdatedPayload,
  type DiningTableView,
  type JoinTableResult,
  type MemberRole,
  type MenuItemView,
  type ModifierGroupView,
  type OrderingMode,
  realtimeRooms,
  type SendRoundResult,
  type SessionItemResult,
  type SessionState,
  type StaffAddItemResult,
  type TableBill,
  tableBillSchema,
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
  return `bill-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

describe.skipIf(!runtime.ready)(
  'asking for the bill and reading it (P5-T02.a, ADR-070, ADR-071)',
  () => {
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
      const email = uniqueEmail(`bill-${role}`);
      await client.post('/v1/auth/sign-up/email', { name: role, email, password: PASSWORD });
      const otp = await latestCode(app, mailer, email);
      await client.post('/v1/auth/email-otp/verify-email', { email, otp });
      const [user] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
      if (!user) throw new Error('no user');
      await query(
        'insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)',
        [uuidv7(), user.id, t.orgId, role],
      );
      const active = await client.post('/v1/auth/organization/set-active', {
        organizationId: t.orgId,
      });
      expect(active.statusCode, active.body).toBe(200);
      return client;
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

    async function staffAdded(t: Table, participantId: string, quantity = 1) {
      const res = await staffAdd(t, hummusFor(t, participantId, quantity));
      expect(res.statusCode, res.body).toBe(201);
      return res.json<StaffAddItemResult>();
    }

    const pid = (who: Phone): string => {
      if (!who.participantId) throw new Error('this phone has not joined');
      return who.participantId;
    };
    const publicUrl = (t: Table, path: string) => `/v1/public/sessions/${t.sessionId}/${path}`;
    const staffUrl = (t: Table, path: string) => `${base(t.rid)}/sessions/${t.sessionId}/${path}`;

    /** The answer of a bill route as it was sent, once it fits the shared schema. */
    function billOf(res: { statusCode: number; body: string }): TableBill {
      expect(res.statusCode, res.body).toBe(200);
      const sent = JSON.parse(res.body) as TableBill;
      // Parsing drops what the schema does not know, so equal means nothing more was sent.
      expect(tableBillSchema.parse(sent)).toEqual(sent);
      return sent;
    }

    const readBill = async (t: Table, who: Phone) =>
      billOf(await call(who, 'GET', publicUrl(t, 'bill')));
    const askBill = (t: Table, who: Phone) => call(who, 'POST', publicUrl(t, 'bill-request'));
    const split = (t: Table, who: Phone, body: Record<string, unknown>) =>
      call(who, 'PUT', publicUrl(t, 'split-mode'), body);
    const payFor = (t: Table, who: Phone, whom: string[], methodHint?: string) =>
      call(who, 'POST', publicUrl(t, 'payment-notes'), {
        payForParticipantIds: whom,
        ...(methodHint ? { methodHint } : {}),
      });
    const staffRead = async (t: Table, client: TestBrowser = t.client) =>
      billOf(await client.get(staffUrl(t, 'bill')));
    const staffPost = (t: Table, path: 'bill-request' | 'reopen', client: TestBrowser = t.client) =>
      client.post(staffUrl(t, path), undefined, key());
    const staffSplit = (t: Table, body: Record<string, unknown>, client: TestBrowser = t.client) =>
      client.put(staffUrl(t, 'split-mode'), body, key());

    async function setRate(t: Table, lbpRate: number) {
      const res = await t.client.put(`${base(t.rid)}/exchange-rate`, { lbpRate }, key());
      expect(res.statusCode, res.body).toBe(200);
    }

    const card = (bill: TableBill, id: string) => {
      const found = bill.people.find((person) => person.participantId === id);
      if (!found) throw new Error('no card for this person');
      return found;
    };

    /** The events a change sent: everything after `count` rows of the outbox. */
    const heardSince = async (t: Table, count: number) => (await events(t.sessionId)).slice(count);
    const eventCount = async (t: Table) => (await events(t.sessionId)).length;

    /** A payment recorded for someone; the routes that record payments come with P5-T03.a. */
    async function paid(t: Table, participantId: string, amountMinor: number): Promise<string> {
      const id = uuidv7();
      await query(
        `insert into payments (id, organization_id, restaurant_id, session_id, method, amount_minor,
                             allocations, payer_participant_id, recorded_by_user_id, recorded_at)
       select $1::uuid, organization_id, restaurant_id, id, 'cash_usd', $3::int,
              jsonb_build_array(jsonb_build_object('participantId', $4::uuid, 'amountMinor', $3::int)),
              $4::uuid, (select user_id from member where organization_id = $5 limit 1), now()
         from table_sessions where id = $2`,
        [id, t.sessionId, amountMinor, participantId, t.orgId],
      );
      return id;
    }

    const auditOf = (entityId: string) =>
      query<{ action: string; actor_type: string; after: Record<string, unknown> }>(
        'select action, actor_type, after from audit_logs where entity_id = $1 order by created_at',
        [entityId],
      );

    /**
     * What `who`'s phone shows after hearing every event sent since `before`, on the rooms it is in:
     * it must be what a fresh read of the state says, or the phone would show a stale bill.
     */
    async function followsEvents(t: Table, who: Phone, before: SessionState, since: number) {
      const rooms = [realtimeRooms.session(t.sessionId), realtimeRooms.participant(pid(who))];
      let shown = before;
      for (const event of await heardSince(t, since)) {
        if (!event.room.some((room) => rooms.includes(room))) continue;
        const result = applySessionEvent(shown, event.type, event.payload);
        expect(result.kind, event.type).toBe('applied');
        if (result.kind === 'applied') shown = result.state;
      }
      const offline = (state: SessionState) => ({
        ...state,
        participants: state.participants.map((person) => ({ ...person, online: false })),
      });
      expect(offline(shown)).toEqual(offline(await state(t, who)));
    }

    it('locks the LBP rate when the bill is asked for and unlocks it when staff reopen (E19)', async () => {
      const t = await table('rate');
      await staffAdded(t, pid(t.rami), 2);
      const open = await readBill(t, t.rami);
      expect(open.session).toMatchObject({ status: 'open', billRequestedAt: null });
      expect(open.money).toMatchObject({ currency: 'USD', lbpRate: 89_500, rateLocked: false });
      expect(open.totals).toMatchObject({
        totalMinor: 800,
        dueMinor: 800,
        // $8.00 at 89,500 is 716,000, to the nearest 5,000.
        secondary: { currency: 'LBP', minor: 715_000 },
      });

      // The owner changes the rate mid-meal: the open table shows the new one.
      await setRate(t, 100_000);
      expect((await readBill(t, t.rami)).money).toMatchObject({
        lbpRate: 100_000,
        rateLocked: false,
      });

      // Nour already called for the bill; Rami now asks for it properly.
      const called = await call(t.nour, 'POST', publicUrl(t, 'waiter-calls'), {
        type: 'request_bill',
      });
      expect(called.statusCode, called.body).toBe(201);
      const water = await call(t.nour, 'POST', publicUrl(t, 'waiter-calls'), { type: 'water' });
      expect(water.statusCode, water.body).toBe(201);
      const before = await version(t.sessionId);
      const count = await eventCount(t);
      const asked = await askBill(t, t.rami);
      expect(asked.headers['cache-control']).toBe('no-store');
      const bill = billOf(asked);
      expect(bill.session).toMatchObject({
        status: 'bill_requested',
        lbpRateSnapshot: 100_000,
        version: (before ?? 0) + 1,
      });
      expect(bill.session.billRequestedAt).not.toBeNull();
      expect(bill.money).toMatchObject({ lbpRate: 100_000, rateLocked: true });

      const heard = await heardSince(t, count);
      expect(heard.map((event) => event.type)).toEqual([
        'session.updated',
        'waiter_call.updated',
        'bill.requested',
        'bill.updated',
      ]);
      expect(new Set(heard.map((event) => event.payload.sessionVersion))).toEqual(
        new Set([(before ?? 0) + 1]),
      );
      expect(heard[1]?.payload).toMatchObject({
        call: { type: 'request_bill', status: 'resolved' },
      });
      expect(heard[2]).toMatchObject({
        room: [realtimeRooms.restaurantStaff(t.rid)],
        payload: { tableId: t.t5.id, participantId: pid(t.rami) },
      });
      expect(heard[3]).toMatchObject({
        room: [realtimeRooms.session(t.sessionId), realtimeRooms.restaurantStaff(t.rid)],
        payload: {
          summary: { totalMinor: 800, paidMinor: 0, dueMinor: 800, currency: 'USD' },
          splitMode: 'by_person',
          lbpRateSnapshot: 100_000,
        },
      });
      const calls = await query<{ type: string; status: string }>(
        'select type, status from waiter_calls where session_id = $1 order by type',
        [t.sessionId],
      );
      expect(calls).toEqual(
        expect.arrayContaining([
          { type: 'request_bill', status: 'resolved' },
          { type: 'water', status: 'open' },
        ]),
      );

      // From now on the rate stays, whatever the owner sets, and phones add nothing.
      await setRate(t, 120_000);
      expect((await readBill(t, t.lina)).money).toMatchObject({
        lbpRate: 100_000,
        rateLocked: true,
      });
      const late = await call(t.lina, 'POST', publicUrl(t, 'items'), {
        menuItemId: t.hummus.id,
        quantity: 1,
        optionIds: [],
      });
      expect(late.statusCode, late.body).toBe(409);
      expect(late.json()).toMatchObject({ code: 'SESSION_NOT_OPEN' });

      // Asking again, from another phone or by staff, changes nothing.
      const settled = await version(t.sessionId);
      billOf(await askBill(t, t.lina));
      billOf(await staffPost(t, 'bill-request'));
      expect(await version(t.sessionId)).toBe(settled);

      // Staff reopen for a late dessert: the new rate, and what they add is billed.
      const reopened = billOf(await staffPost(t, 'reopen'));
      expect(reopened.session).toMatchObject({
        status: 'open',
        lbpRateSnapshot: null,
        billRequestedAt: null,
      });
      expect(reopened.money).toMatchObject({ lbpRate: 120_000, rateLocked: false });
      billOf(await staffPost(t, 'reopen'));
      expect(await version(t.sessionId)).toBe((settled ?? 0) + 1);
      await staffAdded(t, pid(t.lina));
      const dessert = await readBill(t, t.lina);
      expect(dessert.totals?.totalMinor).toBe(1_200);
      expect(card(dessert, pid(t.lina)).totalMinor).toBe(400);
      const again = billOf(await askBill(t, t.lina));
      expect(again.session.lbpRateSnapshot).toBe(120_000);

      const audits = await auditOf(t.sessionId);
      expect(audits.map((entry) => [entry.action, entry.actor_type])).toEqual(
        expect.arrayContaining([
          ['session.bill_request', 'diner'],
          ['session.reopen', 'user'],
        ]),
      );
    });

    it('refuses a bill for nothing, and takes an order that still waits for staff', async () => {
      const t = await table('nothing');
      const item = await add(t, t.rami, 'hummus');
      for (const res of [await askBill(t, t.rami), await staffPost(t, 'bill-request')]) {
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json()).toMatchObject({ code: 'NOTHING_TO_BILL' });
      }
      expect((await state(t, t.rami)).billSummary).toBeNull();

      const sent = await send(t, t.rami, { mode: 'mine' });
      expect(sent.statusCode, sent.body).toBe(201);
      const bill = billOf(await askBill(t, t.lina));
      expect(bill.lines).toEqual([]);
      expect(bill.totals?.totalMinor).toBe(0);

      // Staff accept it after the bill was asked for: it goes on the bill, and every phone hears.
      const count = await eventCount(t);
      const accepted = await t.client.post(
        `${base(t.rid)}/rounds/${sent.json<SendRoundResult>().round.id}/decide`,
        { decisions: [{ itemId: item.id, accept: true }] },
        key(),
      );
      expect(accepted.statusCode, accepted.body).toBe(200);
      const heard = await heardSince(t, count);
      expect(heard.map((event) => event.type)).toEqual(['round.decided', 'bill.updated']);
      expect(heard[1]?.payload).toMatchObject({ summary: { totalMinor: 400 } });
      expect((await readBill(t, t.rami)).lines).toEqual([
        { itemId: item.id, grossMinor: 400, discountMinor: 0, netMinor: 400 },
      ]);

      // Nobody orders at a browse-only table, so it has no bill.
      await query(
        "update table_sessions set ordering_mode_snapshot = 'browse_only' where id = $1",
        [t.sessionId],
      );
      await query("update table_sessions set status = 'open' where id = $1", [t.sessionId]);
      const browsing = await askBill(t, t.nour);
      expect(browsing.statusCode, browsing.body).toBe(409);
      expect(browsing.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    });

    it('splits by person, equally or by custom amounts, until a payment counts', async () => {
      const t = await table('split');
      const shared = await staffAdded(t, pid(t.rami));
      const shares = await t.client.put(
        `${base(t.rid)}/session-items/${shared.item.id}/shares`,
        {
          shares: [
            { participantId: pid(t.rami), weight: 1 },
            { participantId: pid(t.lina), weight: 1 },
          ],
        },
        key(),
      );
      expect(shares.statusCode, shares.body).toBe(200);
      const salad = await staffAdd(t, {
        participantId: pid(t.nour),
        menuItemId: t.fattoush.id,
        quantity: 1,
        optionIds: [t.lemon],
      });
      expect(salad.statusCode, salad.body).toBe(201);

      const byPerson = await readBill(t, t.lina);
      expect(byPerson.split).toEqual({
        chosen: 'by_person',
        inForce: 'by_person',
        includeEveryone: false,
        customAmounts: null,
        customLeftMinor: null,
        changeable: true,
      });
      expect(byPerson.people.map((person) => person.totalMinor)).toEqual([200, 200, 600]);
      expect(card(byPerson, pid(t.lina)).items).toEqual([
        { itemId: shared.item.id, weight: 1, totalWeight: 2, amountMinor: 200 },
      ]);

      // Only the host switches it from a phone, and never to custom amounts.
      const guest = await split(t, t.lina, { mode: 'equal' });
      expect(guest.statusCode, guest.body).toBe(403);
      expect(guest.json()).toMatchObject({ code: 'HOST_ONLY' });
      expect((await split(t, t.rami, { mode: 'custom' })).statusCode).toBe(400);
      const count = await eventCount(t);
      const equal = billOf(await split(t, t.rami, { mode: 'equal' }));
      expect(equal.people.map((person) => person.totalMinor)).toEqual([334, 333, 333]);
      expect(equal.people.map((person) => person.ownTotalMinor)).toEqual([200, 200, 600]);
      expect((await heardSince(t, count)).map((event) => [event.type, event.payload])).toEqual([
        ['bill.updated', expect.objectContaining({ splitMode: 'equal' })],
      ]);
      const settled = await version(t.sessionId);
      billOf(await split(t, t.rami, { mode: 'equal' }));
      expect(await version(t.sessionId)).toBe(settled);

      // Someone who had nothing counts only with "include everyone".
      const teta = await t.client.post(staffUrl(t, 'guests'), { displayName: 'Teta' }, key());
      expect(teta.statusCode, teta.body).toBe(201);
      expect((await readBill(t, t.rami)).people.map((person) => person.totalMinor)).toEqual([
        334, 333, 333, 0,
      ]);
      const everyone = billOf(await split(t, t.rami, { mode: 'equal', includeEveryone: true }));
      expect(everyone.people.map((person) => person.totalMinor)).toEqual([250, 250, 250, 250]);

      // Staff set custom amounts: people on this bill, coming exactly to its total.
      const amounts = (rami: number, lina: number, who = pid(t.lina)) => ({
        mode: 'custom',
        customAmounts: [
          { participantId: pid(t.rami), amountMinor: rami },
          { participantId: who, amountMinor: lina },
        ],
      });
      const short = await staffSplit(t, amounts(500, 400));
      expect(short.statusCode, short.body).toBe(422);
      expect(short.json()).toMatchObject({
        code: 'CUSTOM_SPLIT_TOTAL',
        customLeftMinor: 100,
        totalMinor: 1_000,
      });
      const nobody = uuidv7();
      const stranger = await staffSplit(t, amounts(500, 500, nobody));
      expect(stranger.statusCode, stranger.body).toBe(409);
      expect(stranger.json()).toMatchObject({
        code: 'BILL_PERSON_INVALID',
        participantIds: [nobody],
      });
      expect((await staffSplit(t, { mode: 'custom' })).statusCode).toBe(400);
      const waiter = await member(t, 'staff');
      const custom = billOf(await staffSplit(t, amounts(700, 300), waiter));
      expect(custom.split).toMatchObject({
        chosen: 'custom',
        inForce: 'custom',
        customLeftMinor: 0,
      });
      expect(custom.people.map((person) => person.totalMinor)).toEqual([700, 300, 0, 0]);

      // A dish after it: the amounts no longer come to the bill, so it goes by person again.
      await staffAdded(t, pid(t.nour));
      const later = await staffRead(t);
      expect(later.split).toMatchObject({
        chosen: 'custom',
        inForce: 'by_person',
        customLeftMinor: 400,
      });
      expect(later.people.map((person) => person.totalMinor)).toEqual([200, 200, 1_000, 0]);
      const back = billOf(await split(t, t.rami, { mode: 'by_person' }));
      expect(back.split).toMatchObject({ chosen: 'by_person', customAmounts: null });

      // Once a payment counts the split stays, for the host and staff alike; a voided one does not.
      const payment = await paid(t, pid(t.rami), 200);
      const after = await staffRead(t);
      expect(after.split.changeable).toBe(false);
      expect(after.totals).toMatchObject({ paidMinor: 200, dueMinor: 1_200 });
      expect(card(after, pid(t.rami)).status).toBe('paid');
      for (const res of [
        await split(t, t.rami, { mode: 'equal' }),
        await staffSplit(t, { mode: 'equal' }),
      ]) {
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json()).toMatchObject({ code: 'SPLIT_LOCKED' });
      }
      await query('update payments set voided_at = now() where id = $1', [payment]);
      expect(billOf(await split(t, t.rami, { mode: 'equal' })).split.changeable).toBe(true);
    });

    it('keeps one "I’ll pay for…" note per person, seen by the table and staff, never a payment', async () => {
      const t = await table('notes');
      await staffAdded(t, pid(t.rami));
      await staffAdded(t, pid(t.lina));
      const count = await eventCount(t);
      const first = billOf(await payFor(t, t.rami, [pid(t.lina)]));
      expect(first.notes).toEqual([
        expect.objectContaining({
          payerParticipantId: pid(t.rami),
          forParticipantIds: [pid(t.lina)],
          methodHint: null,
        }),
      ]);
      expect(first.totals).toMatchObject({ paidMinor: 0, dueMinor: 800 });
      expect((await heardSince(t, count)).map((event) => event.type)).toEqual(['bill.updated']);

      // The same note again changes nothing; another takes its place.
      const settled = await version(t.sessionId);
      billOf(await payFor(t, t.rami, [pid(t.lina)]));
      expect(await version(t.sessionId)).toBe(settled);
      billOf(await payFor(t, t.rami, [pid(t.lina), pid(t.rami)], 'whish'));
      billOf(await payFor(t, t.nour, [pid(t.nour)]));
      const staff = await staffRead(t);
      expect(
        staff.notes.map((note) => [
          note.payerParticipantId,
          note.forParticipantIds,
          note.methodHint,
        ]),
      ).toEqual([
        [pid(t.rami), [pid(t.rami), pid(t.lina)], 'whish'],
        [pid(t.nour), [pid(t.nour)], null],
      ]);
      const rows = await query<{ withdrawn: boolean }>(
        `select withdrawn_at is not null as withdrawn from payment_notes
        where payer_participant_id = $1 order by id`,
        [pid(t.rami)],
      );
      expect(rows.map((row) => row.withdrawn)).toEqual([true, false]);

      const nobody = uuidv7();
      const stranger = await payFor(t, t.rami, [pid(t.lina), nobody]);
      expect(stranger.statusCode, stranger.body).toBe(409);
      expect(stranger.json()).toMatchObject({
        code: 'BILL_PERSON_INVALID',
        participantIds: [nobody],
      });
      expect((await payFor(t, t.rami, [])).statusCode).toBe(400);
      expect((await payFor(t, t.rami, [pid(t.lina)], 'bitcoin')).statusCode).toBe(400);

      // Taken back, twice; and someone who leaves pays for nobody any more.
      const withdraw = () => call(t.rami, 'DELETE', publicUrl(t, 'payment-notes/mine'));
      expect(billOf(await withdraw()).notes.map((note) => note.payerParticipantId)).toEqual([
        pid(t.nour),
      ]);
      const quiet = await version(t.sessionId);
      billOf(await withdraw());
      expect(await version(t.sessionId)).toBe(quiet);
      const mid = await eventCount(t);
      const left = await call(t.nour, 'POST', publicUrl(t, 'participants/me/leave'));
      expect(left.statusCode, left.body).toBe(200);
      expect((await heardSince(t, mid)).map((event) => event.type)).toEqual([
        'participant.left',
        'bill.updated',
      ]);
      expect((await staffRead(t)).notes).toEqual([]);
      const [note] = await query<{ id: string }>(
        'select id from payment_notes where payer_participant_id = $1 order by id limit 1',
        [pid(t.rami)],
      );
      expect((await auditOf(note?.id ?? '')).map((entry) => entry.action)).toEqual([
        'payment_note.create',
      ]);
    });

    it('shows a phone only its own card where each orders alone, in answers and events (ADR-067)', async () => {
      const t = await table('private', 'diner_with_approval', false);
      const count = await eventCount(t);
      await staffAdded(t, pid(t.rami), 3);
      const linas = await staffAdded(t, pid(t.lina));

      const rami = await readBill(t, t.rami);
      expect(rami.totals).toBeNull();
      expect(rami.people.map((person) => [person.participantId, person.totalMinor])).toEqual([
        [pid(t.rami), 1_200],
      ]);
      expect(rami.lines.map((line) => line.netMinor)).toEqual([1_200]);
      expect(rami.split.changeable).toBe(false);
      const text = JSON.stringify(rami);
      expect(text).not.toContain(pid(t.lina));
      expect(text).not.toContain(linas.item.id);
      // Nour had nothing: an empty card, and nothing of anyone's.
      const nour = await readBill(t, t.nour);
      expect(nour.lines).toEqual([]);
      expect(nour.people.map((person) => person.totalMinor)).toEqual([0]);
      expect((await state(t, t.rami)).billSummary).toMatchObject({ totalMinor: 1_200 });
      expect((await state(t, t.lina)).billSummary).toMatchObject({ totalMinor: 400 });
      expect((await state(t, t.nour)).billSummary).toBeNull();

      // Staff see every card.
      const staff = await staffRead(t);
      expect(staff.totals?.totalMinor).toBe(1_600);
      expect(staff.people.map((person) => person.totalMinor)).toEqual([1_200, 400, 0]);

      // Each person's room carries only their own totals; the table's go to staff alone.
      const totalsIn = async (since: number) => {
        const sums = new Map<string, Set<number | null>>();
        for (const event of await heardSince(t, since)) {
          if (event.type !== 'bill.updated') continue;
          const { summary } = event.payload as BillUpdatedPayload & Record<string, unknown>;
          for (const room of event.room) {
            sums.set(room, (sums.get(room) ?? new Set()).add(summary?.totalMinor ?? null));
          }
        }
        return Object.fromEntries([...sums].map(([room, totals]) => [room, [...totals]]));
      };
      const alone = {
        [realtimeRooms.participant(pid(t.rami))]: [1_200],
        [realtimeRooms.participant(pid(t.lina))]: [null, 400],
        [realtimeRooms.participant(pid(t.nour))]: [null],
        [realtimeRooms.restaurantStaff(t.rid)]: [1_200, 1_600],
      };
      expect(await totalsIn(count)).toEqual(alone);

      // No equal split and nobody pays for anybody else, whoever asks.
      for (const res of [
        await split(t, t.rami, { mode: 'equal' }),
        await payFor(t, t.rami, [pid(t.lina)]),
        await staffSplit(t, { mode: 'equal' }),
      ]) {
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json()).toMatchObject({ code: 'GROUP_ORDERING_OFF' });
      }

      // Anyone asks for the bill, for the whole table; the answer and events stay each one's own.
      const mid = await eventCount(t);
      const asked = billOf(await askBill(t, t.nour));
      expect(asked.session.status).toBe('bill_requested');
      expect(JSON.stringify(asked)).not.toContain(pid(t.rami));
      expect(await totalsIn(mid)).toEqual({
        ...alone,
        [realtimeRooms.participant(pid(t.lina))]: [400],
        [realtimeRooms.restaurantStaff(t.rid)]: [1_600],
      });

      // Someone else's money: the person learns it is covered, not by whom.
      const payment = await paid(t, pid(t.lina), 400);
      await query('update payments set payer_participant_id = $2 where id = $1', [
        payment,
        pid(t.rami),
      ]);
      const covered = await readBill(t, t.lina);
      expect(covered.people[0]).toMatchObject({ status: 'covered_by', coveredByIds: [] });
      expect(JSON.stringify(covered)).not.toContain(pid(t.rami));
      expect(card(await staffRead(t), pid(t.lina)).coveredByIds).toEqual([pid(t.rami)]);
    });

    it.each([
      ['a group', true],
      ['phones on their own', false],
    ])(
      'sends %s everything a phone needs to show its totals without a re-read',
      async (_, group) => {
        const t = await table('follow', 'diner_with_approval', group);
        const before = await state(t, t.lina);
        const count = await eventCount(t);
        const first = await staffAdded(t, pid(t.lina), 2);
        await staffAdded(t, pid(t.rami));
        if (group) billOf(await split(t, t.rami, { mode: 'equal' }));
        const voided = await t.client.post(
          `${base(t.rid)}/session-items/${first.item.id}/void`,
          { reason: 'Wrong table' },
          key(),
        );
        expect(voided.statusCode, voided.body).toBe(200);
        await staffAdded(t, pid(t.lina));
        billOf(await askBill(t, t.rami));
        billOf(await staffPost(t, 'reopen'));
        billOf(await askBill(t, t.rami));
        await followsEvents(t, t.lina, before, count);
      },
    );

    it('limits how often one person reads the bill and asks for it', async () => {
      const t = await table('limits');
      await staffAdded(t, pid(t.rami));
      for (let read = 0; read < BILL_READS_PER_MINUTE; read += 1) {
        expect((await call(t.rami, 'GET', publicUrl(t, 'bill'))).statusCode).toBe(200);
      }
      const over = await call(t.rami, 'GET', publicUrl(t, 'bill'));
      expect(over.statusCode, over.body).toBe(429);
      expect(over.json()).toMatchObject({ code: 'RATE_LIMITED' });
      expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
      // Someone else at the same table, on the same Wi-Fi, still reads.
      expect(
        (await call({ ...t.lina, ip: t.rami.ip }, 'GET', publicUrl(t, 'bill'))).statusCode,
      ).toBe(200);

      for (let asked = 0; asked < 2; asked += 1) {
        billOf(await askBill(t, t.rami));
        // Asking again while it is asked for costs nothing.
        billOf(await askBill(t, t.rami));
        billOf(await staffPost(t, 'reopen'));
      }
      const third = await askBill(t, t.rami);
      expect(third.statusCode, third.body).toBe(429);
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      expect((await state(t, t.lina)).session.status).toBe('open');
    });

    it('is for the table and its floor staff, while the table is open', async () => {
      const t = await table('roles');
      await staffAdded(t, pid(t.rami));
      const waiter = await member(t, 'staff');
      expect((await staffRead(t, waiter)).totals?.totalMinor).toBe(400);
      billOf(await staffPost(t, 'bill-request', waiter));
      billOf(await staffPost(t, 'reopen', waiter));
      billOf(await staffSplit(t, { mode: 'equal' }, waiter));
      const kitchen = await member(t, 'kitchen');
      expect((await kitchen.get(staffUrl(t, 'bill'))).statusCode).toBe(403);
      expect((await staffPost(t, 'bill-request', kitchen)).statusCode).toBe(403);
      expect((await staffPost(t, 'reopen', kitchen)).statusCode).toBe(403);
      expect((await staffSplit(t, { mode: 'by_person' }, kitchen)).statusCode).toBe(403);

      // Another restaurant's staff find nothing, another table's phone reads nothing.
      const other = await table('roles-other');
      const elsewhere = await other.client.get(`${base(other.rid)}/sessions/${t.sessionId}/bill`);
      expect(elsewhere.statusCode, elsewhere.body).toBe(404);
      expect((await call(other.rami, 'GET', publicUrl(t, 'bill'))).statusCode).toBe(403);
      expect((await call(await phone(), 'GET', publicUrl(t, 'bill'))).statusCode).toBe(401);

      // Someone who left reads it no more; a closed table's bill is gone from both sides.
      const left = await call(t.lina, 'POST', publicUrl(t, 'participants/me/leave'));
      expect(left.statusCode, left.body).toBe(200);
      expect((await call(t.lina, 'GET', publicUrl(t, 'bill'))).statusCode).toBe(403);
      const closed = await t.client.post(staffUrl(t, 'close'), undefined, key());
      expect(closed.statusCode, closed.body).toBe(200);
      for (const res of [
        await call(t.rami, 'GET', publicUrl(t, 'bill')),
        await askBill(t, t.rami),
        await t.client.get(staffUrl(t, 'bill')),
        await staffPost(t, 'reopen'),
      ]) {
        expect(res.statusCode, res.body).toBe(410);
        expect(res.json()).toMatchObject({ code: 'SESSION_CLOSED' });
      }
    });
  },
);
