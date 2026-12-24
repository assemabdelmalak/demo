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
  billDocumentSchema,
  type BillUpdatedPayload,
  type DailyReport,
  dailyReportSchema,
  type DiningTableView,
  type JoinTableResult,
  type LiveFloor,
  type MemberRole,
  type MenuItemView,
  type ModifierGroupView,
  type MyReceipt,
  type OrderingMode,
  realtimeRooms,
  type Receipt,
  receiptSchema,
  type SendRoundResult,
  type SessionItemResult,
  type SessionState,
  type StaffAddItemResult,
  type StaffTableDetail,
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
  'the bill: asking, reading, paying, closing, the day (P5-T02.a to P5-T05.a, ADR-070 to ADR-074)',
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

    const pay = (
      t: Table,
      body: Record<string, unknown>,
      client: TestBrowser = t.client,
      k = key(),
    ) => client.post(staffUrl(t, 'payments'), body, k);
    const voidPayment = (
      t: Table,
      id: string,
      client: TestBrowser = t.client,
      reason = 'Wrong table',
    ) => client.post(`${base(t.rid)}/payments/${id}/void`, { reason }, key());
    const discount = (t: Table, body: Record<string, unknown>, client: TestBrowser = t.client) =>
      client.post(staffUrl(t, 'discounts'), { reason: 'Regulars', ...body }, key());
    const removeDiscount = (t: Table, id: string, client: TestBrowser = t.client) =>
      client.delete(`${base(t.rid)}/discounts/${id}`, key());
    const part = (participantId: string, amountMinor: number) => ({ participantId, amountMinor });

    /** What only staff read of a bill. */
    function staffPart(bill: TableBill) {
      if (!bill.staff) throw new Error('not a bill for staff');
      return bill.staff;
    }

    /** A card payment by someone for themselves, recorded by staff; gives its ID. */
    async function paid(t: Table, participantId: string, amountMinor: number): Promise<string> {
      const bill = billOf(
        await pay(t, {
          method: 'card',
          allocations: [part(participantId, amountMinor)],
          payerParticipantId: participantId,
        }),
      );
      const last = staffPart(bill).payments.at(-1);
      if (!last) throw new Error('no payment on the bill');
      return last.id;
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
      billOf(await voidPayment(t, payment));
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

      // Rami asks for the bill; the answer and events stay each one's own.
      const mid = await eventCount(t);
      const asked = billOf(await askBill(t, t.rami));
      expect(asked.session.status).toBe('bill_requested');
      expect(JSON.stringify(asked)).not.toContain(pid(t.lina));
      expect(await totalsIn(mid)).toEqual({
        ...alone,
        [realtimeRooms.participant(pid(t.lina))]: [400],
        [realtimeRooms.restaurantStaff(t.rid)]: [1_600],
      });

      // Someone else's money: the person learns it is covered, not by whom.
      const paidFrom = await eventCount(t);
      billOf(
        await pay(t, {
          method: 'whish',
          allocations: [part(pid(t.lina), 400)],
          payerParticipantId: pid(t.rami),
        }),
      );
      // The payment itself is staff's to hear; each phone gets its own new totals.
      expect((await heardSince(t, paidFrom)).map((event) => [event.type, event.room])).toEqual([
        ['payment.recorded', [realtimeRooms.restaurantStaff(t.rid)]],
        ['bill.updated', [realtimeRooms.participant(pid(t.rami))]],
        ['bill.updated', [realtimeRooms.participant(pid(t.lina))]],
        ['bill.updated', [realtimeRooms.participant(pid(t.nour))]],
        ['bill.updated', [realtimeRooms.restaurantStaff(t.rid)]],
      ]);
      const covered = await readBill(t, t.lina);
      expect(covered.people[0]).toMatchObject({ status: 'covered_by', coveredByIds: [] });
      expect(JSON.stringify(covered)).not.toContain(pid(t.rami));
      expect(card(await staffRead(t), pid(t.lina)).coveredByIds).toEqual([pid(t.rami)]);
      expect(covered.staff).toBeNull();

      // More for Lina after it: Lina's phone says so, and Rami's says nothing of it.
      await staffAdded(t, pid(t.lina));
      expect((await readBill(t, t.lina)).owesAgainIds).toEqual([pid(t.lina)]);
      expect((await readBill(t, t.rami)).owesAgainIds).toEqual([]);
    });

    it('stops only the phone that asks where each orders alone (the owner, 2026-12-24)', async () => {
      const t = await table('ask-alone', 'diner_with_approval', false);
      const refused = (res: { statusCode: number; body: string }, code = 'SESSION_NOT_OPEN') => {
        expect(res.statusCode, res.body).toBe(409);
        expect(JSON.parse(res.body)).toMatchObject({ code });
      };
      const hummus = { menuItemId: t.hummus.id, quantity: 1, optionIds: [] };
      const addTo = (who: Phone) => call(who, 'POST', publicUrl(t, 'items'), hummus);
      const reopenFor = (who: Phone) =>
        t.client.post(staffUrl(t, `participants/${pid(who)}/reopen`), undefined, key());
      const statusOf = async (who: Phone) => (await state(t, who)).session.status;
      const tile = async () => {
        const floor = (await t.client.get(`${base(t.rid)}/live`)).json<LiveFloor>();
        return floor.tables.find((entry) => entry.id === t.t5.id)?.session;
      };
      const detail = async () =>
        (await t.client.get(`${base(t.rid)}/sessions/${t.sessionId}`)).json<StaffTableDetail>();

      // What somebody else sent is no bill of Rami's.
      await staffAdded(t, pid(t.lina));
      refused(await askBill(t, t.rami), 'NOTHING_TO_BILL');
      await staffAdded(t, pid(t.rami));
      const draft = await add(t, t.rami, 'hummus');
      for (const who of [t.rami, t.lina]) {
        const called = await call(who, 'POST', publicUrl(t, 'waiter-calls'), {
          type: 'request_bill',
        });
        expect(called.statusCode, called.body).toBe(201);
      }

      const count = await eventCount(t);
      const asked = billOf(await askBill(t, t.rami));
      expect(asked.session.status).toBe('bill_requested');
      expect(asked.session.billRequestedAt).not.toBeNull();
      expect(asked.money.rateLocked).toBe(true);
      const staffRoom = realtimeRooms.restaurantStaff(t.rid);
      const ramis = realtimeRooms.participant(pid(t.rami));
      expect(
        (await heardSince(t, count))
          .filter((event) => event.type !== 'bill.updated')
          .map(({ type, room, payload }) => [type, room, payload.status ?? payload.participantId]),
      ).toEqual([
        ['session.updated', [ramis], 'bill_requested'],
        // Rami's "the bill" call is done; Lina's still waits for staff.
        ['waiter_call.updated', [ramis, staffRoom], undefined],
        ['bill.requested', [staffRoom], pid(t.rami)],
      ]);

      // Rami's phone adds, changes and sends nothing more, and staff add nothing for Rami.
      refused(await addTo(t.rami));
      refused(await call(t.rami, 'DELETE', publicUrl(t, `items/${draft.id}`)));
      refused(await send(t, t.rami, { mode: 'mine' }));
      refused(await staffAdd(t, hummusFor(t, pid(t.rami))));
      // Leaving and coming back does not go round it.
      expect((await call(t.rami, 'POST', publicUrl(t, 'participants/me/leave'))).statusCode).toBe(
        200,
      );
      const back = await join(t.rami, t.t5.qrToken, 'Rami');
      expect(back.json<JoinTableResult>().session.status).toBe('bill_requested');
      refused(await addTo(t.rami));

      // Lina goes on ordering, and nothing says that anybody asked.
      expect(await statusOf(t.lina)).toBe('open');
      expect((await readBill(t, t.lina)).session).toMatchObject({
        status: 'open',
        billRequestedAt: null,
      });
      expect((await addTo(t.lina)).statusCode).toBe(201);
      expect((await send(t, t.lina, { mode: 'mine' })).statusCode).toBe(201);
      await staffAdded(t, pid(t.lina));

      // Staff see who asked at a table still open, and one pound rate for everybody.
      expect(await tile()).toMatchObject({
        status: 'open',
        billRequestedAt: asked.session.billRequestedAt,
      });
      expect(await detail()).toMatchObject({
        session: { status: 'open' },
        billAskedIds: [pid(t.rami)],
      });
      const rate = asked.money.lbpRate;
      await setRate(t, rate + 10_000);
      expect((await staffRead(t)).money).toMatchObject({ lbpRate: rate, rateLocked: true });

      // Rami pays: the floor waits for nobody's bill, the phone still orders nothing, and the
      // table cannot close while Lina owes.
      const payment = await paid(t, pid(t.rami), 400);
      expect((await tile())?.billRequestedAt).toBeNull();
      expect(await statusOf(t.rami)).toBe('bill_requested');
      expect((await staffRead(t)).money.lbpRate).toBe(rate);
      // Taken back, Rami waits for the bill again.
      billOf(await voidPayment(t, payment));
      expect((await tile())?.billRequestedAt).toBe(asked.session.billRequestedAt);

      // Lina asks too. Staff let Rami order again: Lina's bill keeps its rate and stays asked for.
      billOf(await askBill(t, t.lina));
      billOf(await reopenFor(t.rami));
      expect([await statusOf(t.rami), await statusOf(t.lina)]).toEqual(['open', 'bill_requested']);
      expect((await staffRead(t)).money).toMatchObject({ lbpRate: rate, rateLocked: true });
      expect((await detail()).billAskedIds).toEqual([pid(t.lina)]);
      expect((await addTo(t.rami)).statusCode).toBe(201);
      // Nobody's ask is left: the rate follows the restaurant's again.
      const opened = billOf(await reopenFor(t.lina));
      expect(opened.money).toMatchObject({ lbpRate: rate + 10_000, rateLocked: false });
      expect(opened.session.billRequestedAt).toBeNull();
      // Someone who did not ask stays as they are.
      const { version: settled } = opened.session;
      expect(billOf(await reopenFor(t.nour)).session.version).toBe(settled);

      // Staff ask for the whole table: every phone stops, until they open it again for everybody.
      billOf(await askBill(t, t.lina));
      billOf(await staffPost(t, 'bill-request'));
      refused(await addTo(t.rami));
      billOf(await reopenFor(t.lina));
      expect(await statusOf(t.lina)).toBe('bill_requested');
      billOf(await askBill(t, t.rami));
      billOf(await staffPost(t, 'reopen'));
      expect([await statusOf(t.rami), await statusOf(t.lina)]).toEqual(['open', 'open']);
      expect((await detail()).billAskedIds).toEqual([]);

      const audited = (await auditOf(t.sessionId)).map((entry) => entry.action);
      expect(audited.filter((action) => action === 'session.bill_request')).toHaveLength(4);
      expect(audited.filter((action) => action === 'session.reopen')).toHaveLength(4);

      // A group has nobody's own ask, and a stranger is nobody at the table.
      const group = await table('ask-group');
      const theirs = (id: string) => staffUrl(group, `participants/${id}/reopen`);
      billOf(await group.client.post(theirs(pid(group.rami)), undefined, key()));
      const nobody = await group.client.post(theirs(pid(t.rami)), undefined, key());
      expect(nobody.statusCode, nobody.body).toBe(404);
    });

    it.each([
      ['a group', true],
      ['phones on their own', false],
    ])(
      'sends %s everything a phone needs to show its totals without a re-read',
      async (_, group) => {
        const t = await table('follow', 'diner_with_approval', group);
        const before = { lina: await state(t, t.lina), rami: await state(t, t.rami) };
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
        // Where each orders alone only Rami's phone stopped, and only Rami's starts again.
        const reopened = group
          ? await staffPost(t, 'reopen')
          : await t.client.post(
              staffUrl(t, `participants/${pid(t.rami)}/reopen`),
              undefined,
              key(),
            );
        expect(billOf(reopened).money.rateLocked).toBe(false);
        billOf(await askBill(t, t.rami));
        const payment = await paid(t, pid(t.lina), 100);
        billOf(await discount(t, { scope: 'bill', type: 'percent', value: 1_000 }));
        await paid(t, pid(t.rami), 50);
        billOf(await voidPayment(t, payment));
        await followsEvents(t, t.lina, before.lina, count);
        await followsEvents(t, t.rami, before.rami, count);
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
      const closed = await t.client.post(
        staffUrl(t, 'close'),
        { force: true, reason: 'Left' },
        key(),
      );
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

    // ── Payments and discounts (P5-T03.a, ADR-072) ──────────────────────────────────────────────

    it('records a part, the rest and a payment for someone else, and tells the table and staff', async () => {
      const t = await table('pay');
      await staffAdded(t, pid(t.rami), 4);
      await staffAdded(t, pid(t.lina));
      const waiter = await member(t, 'staff');
      const before = await version(t.sessionId);
      const count = await eventCount(t);
      const answer = await pay(
        t,
        {
          method: 'whish',
          allocations: [part(pid(t.rami), 1_000)],
          payerParticipantId: pid(t.rami),
          tipMinor: 200,
          externalReference: ' WHISH-998877 ',
        },
        waiter,
      );
      expect(answer.headers['cache-control']).toBe('no-store');
      const first = billOf(answer);
      expect(first.session.version).toBe((before ?? 0) + 1);
      // The tip is no part of the bill.
      expect(first.totals).toMatchObject({ totalMinor: 2_000, paidMinor: 1_000, dueMinor: 1_000 });
      expect(card(first, pid(t.rami))).toMatchObject({ status: 'partial', dueMinor: 600 });
      expect(staffPart(first).payments).toEqual([
        expect.objectContaining({
          method: 'whish',
          amountMinor: 1_000,
          allocations: [part(pid(t.rami), 1_000)],
          tipMinor: 200,
          tendered: null,
          changeGiven: null,
          lbpRate: 89_500,
          referenceEnding: '8877',
          voidedAt: null,
        }),
      ]);

      const heard = await heardSince(t, count);
      expect(heard.map((event) => [event.type, event.room])).toEqual([
        [
          'payment.recorded',
          [realtimeRooms.session(t.sessionId), realtimeRooms.restaurantStaff(t.rid)],
        ],
        [
          'bill.updated',
          [realtimeRooms.session(t.sessionId), realtimeRooms.restaurantStaff(t.rid)],
        ],
      ]);
      expect(heard[0]?.payload).toMatchObject({
        sessionVersion: (before ?? 0) + 1,
        payment: { method: 'whish', amountMinor: 1_000, payerParticipantId: pid(t.rami) },
      });
      expect(heard[1]?.payload).toMatchObject({ summary: { paidMinor: 1_000, dueMinor: 1_000 } });

      // The reference is kept whole in its row, and is nowhere else.
      const id = staffPart(first).payments[0]?.id ?? '';
      const [row] = await query<{ external_reference: string; recorded_by_user_id: string }>(
        'select external_reference, recorded_by_user_id from payments where id = $1',
        [id],
      );
      expect(row?.external_reference).toBe('WHISH-998877');
      const audits = await auditOf(id);
      expect(audits).toMatchObject([
        {
          action: 'payment.record',
          actor_type: 'user',
          after: { amountMinor: 1_000, tipMinor: 200, hasReference: true },
        },
      ]);
      expect(JSON.stringify([answer.body, heard, audits])).not.toContain('WHISH');

      // Rami pays the rest of theirs and Lina's part.
      const both = billOf(
        await pay(t, {
          method: 'card',
          allocations: [part(pid(t.rami), 600), part(pid(t.lina), 400)],
          payerParticipantId: pid(t.rami),
        }),
      );
      expect(both.totals).toMatchObject({ paidMinor: 2_000, dueMinor: 0 });
      expect(card(both, pid(t.rami)).status).toBe('paid');
      expect(card(both, pid(t.lina))).toMatchObject({
        status: 'covered_by',
        coveredByIds: [pid(t.rami)],
      });
      const phone = await readBill(t, t.lina);
      expect(phone.staff).toBeNull();
      expect(phone.people).toEqual(both.people);
      expect((await state(t, t.nour)).billSummary).toMatchObject({ dueMinor: 0 });

      // E9: a dish after it is due again, and the bill says that it is new.
      expect(both.owesAgainIds).toEqual([]);
      await staffAdded(t, pid(t.lina));
      const dessert = await readBill(t, t.lina);
      expect(dessert.totals).toMatchObject({ totalMinor: 2_400, dueMinor: 400 });
      expect(card(dessert, pid(t.lina)).status).toBe('partial');
      expect(dessert.owesAgainIds).toEqual([pid(t.lina)]);
    });

    it('takes cash in dollars and pounds when it comes to the payment, its tip and the change', async () => {
      const t = await table('cash');
      await staffAdded(t, pid(t.rami), 4);
      await staffAdded(t, pid(t.lina));
      const cash = (
        amount: number,
        tendered: Record<string, unknown>[],
        changeGiven?: Record<string, unknown>[],
        rest: Record<string, unknown> = {},
      ) =>
        pay(t, {
          method: 'cash',
          allocations: [part(pid(t.rami), amount)],
          tendered,
          ...(changeGiven ? { changeGiven } : {}),
          ...rest,
        });
      const usd = (amount: number) => ({ currency: 'USD', amount });
      const lbp = (amount: number) => ({ currency: 'LBP', amount });

      // $12.83 with $20: $7 back keeps 17 cents that are neither tip nor change.
      for (const [changeGiven, differenceMinor] of [
        [undefined, -717],
        [[usd(700)], -17],
        [[usd(800)], 83],
      ] as const) {
        const refused = await cash(1_283, [usd(2_000)], changeGiven && [...changeGiven]);
        expect(refused.statusCode, refused.body).toBe(422);
        expect(refused.json()).toMatchObject({ code: 'CASH_MISMATCH', differenceMinor });
      }
      expect((await cash(1_283, [])).statusCode).toBe(400);
      expect((await staffRead(t)).totals?.paidMinor).toBe(0);

      const mixed = billOf(await cash(1_283, [usd(2_000)], [usd(700), lbp(15_000)]));
      expect(staffPart(mixed).payments.at(-1)).toMatchObject({
        method: 'cash_usd',
        amountMinor: 1_283,
        tendered: [usd(2_000)],
        changeGiven: [usd(700), lbp(15_000)],
        lbpRate: 89_500,
      });

      // The bill is asked for: its rate is locked, and a payment keeps it whatever comes later.
      await setRate(t, 100_000);
      billOf(await askBill(t, t.rami));
      await setRate(t, 120_000);
      // $3.17 left is 317,000 LBP, which the bill shows as 315,000.
      const pounds = billOf(await cash(317, [lbp(315_000)]));
      expect(staffPart(pounds).payments.at(-1)).toMatchObject({
        method: 'cash_lbp',
        tendered: [lbp(315_000)],
        changeGiven: [],
        lbpRate: 100_000,
      });
      expect(card(pounds, pid(t.rami))).toMatchObject({ status: 'paid', dueMinor: 0 });

      // Keeping the rest as a tip: $4 paid with $5.
      const tipped = billOf(
        await pay(t, {
          method: 'cash',
          allocations: [part(pid(t.lina), 400)],
          tipMinor: 100,
          tendered: [usd(500)],
        }),
      );
      expect(staffPart(tipped).payments.at(-1)).toMatchObject({ amountMinor: 400, tipMinor: 100 });
      expect(tipped.totals).toMatchObject({ totalMinor: 2_000, paidMinor: 2_000, dueMinor: 0 });
    });

    it('never takes more than is due, from two tablets at once or a payment sent twice', async () => {
      const t = await table('over');
      await staffAdded(t, pid(t.rami));
      await staffAdded(t, pid(t.lina));
      const waiter = await member(t, 'staff');
      const over = await pay(t, {
        method: 'card',
        allocations: [part(pid(t.rami), 401), part(pid(t.lina), 400)],
      });
      expect(over.statusCode, over.body).toBe(409);
      expect(over.json()).toMatchObject({
        code: 'PAYMENT_OVER_DUE',
        people: [{ participantId: pid(t.rami), dueMinor: 400 }],
      });
      const nobody = uuidv7();
      for (const body of [
        { allocations: [part(nobody, 100)] },
        { allocations: [part(pid(t.rami), 100)], payerParticipantId: nobody },
      ]) {
        const stranger = await pay(t, { method: 'card', ...body });
        expect(stranger.statusCode, stranger.body).toBe(409);
        expect(stranger.json()).toMatchObject({
          code: 'BILL_PERSON_INVALID',
          participantIds: [nobody],
        });
      }

      const ramis = { method: 'card', allocations: [part(pid(t.rami), 400)] };
      const race = await Promise.all([pay(t, ramis), pay(t, ramis, waiter)]);
      expect(race.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      const late = race.find((res) => res.statusCode === 409);
      expect(late?.json()).toMatchObject({
        code: 'PAYMENT_OVER_DUE',
        people: [{ participantId: pid(t.rami), dueMinor: 0 }],
      });

      const linas = { method: 'card', allocations: [part(pid(t.lina), 150)] };
      const same = key();
      billOf(await pay(t, linas, t.client, same));
      billOf(await pay(t, linas, t.client, same));
      const bill = await staffRead(t);
      expect(bill.totals).toMatchObject({ paidMinor: 550, dueMinor: 250 });
      expect(staffPart(bill).payments.map((payment) => payment.amountMinor)).toEqual([400, 150]);
    });

    it('lets a manager void a payment, once and with a reason, and what it paid is due again', async () => {
      const t = await table('void');
      await staffAdded(t, pid(t.rami));
      const waiter = await member(t, 'staff');
      const manager = await member(t, 'manager');
      const id = await paid(t, pid(t.rami), 400);
      const asWaiter = await voidPayment(t, id, waiter);
      expect(asWaiter.statusCode, asWaiter.body).toBe(403);
      expect((await voidPayment(t, id, manager, ' ')).statusCode).toBe(400);

      const count = await eventCount(t);
      const voided = billOf(await voidPayment(t, id, manager, 'Paid at the next table'));
      expect(voided.totals).toMatchObject({ paidMinor: 0, dueMinor: 400 });
      expect(card(voided, pid(t.rami)).status).toBe('unpaid');
      // It stays on staff's list, marked, and no longer locks the split.
      expect(staffPart(voided).payments).toEqual([
        expect.objectContaining({ id, voidReason: 'Paid at the next table' }),
      ]);
      expect(staffPart(voided).payments[0]?.voidedAt).not.toBeNull();
      expect(voided.split.changeable).toBe(true);
      expect(voided.owesAgainIds).toEqual([]);
      const heard = await heardSince(t, count);
      expect(heard.map((event) => event.type)).toEqual(['payment.voided', 'bill.updated']);
      expect(JSON.stringify(heard)).not.toContain('next table');

      const settled = await version(t.sessionId);
      const again = billOf(await voidPayment(t, id, manager, 'Again'));
      expect(staffPart(again).payments[0]?.voidReason).toBe('Paid at the next table');
      expect(await version(t.sessionId)).toBe(settled);
      expect((await auditOf(id)).map((entry) => entry.action)).toEqual([
        'payment.record',
        'payment.void',
      ]);
      expect((await voidPayment(t, uuidv7())).statusCode).toBe(404);
    });

    it('lets a manager take money off a dish, a person or the bill, and put it back', async () => {
      const t = await table('discounts');
      const { item } = await staffAdded(t, pid(t.rami), 2);
      await staffAdded(t, pid(t.lina), 3);
      const draft = await add(t, t.nour, 'hummus');
      const waiter = await member(t, 'staff');
      const manager = await member(t, 'manager');
      const ten = { scope: 'bill', type: 'percent', value: 1_000 };
      expect((await discount(t, ten, waiter)).statusCode).toBe(403);

      const count = await eventCount(t);
      const onDish = billOf(
        await discount(
          t,
          { scope: 'item', targetId: item.id, type: 'percent', value: 5_000 },
          manager,
        ),
      );
      expect(onDish.lines.find((line) => line.itemId === item.id)).toMatchObject({
        grossMinor: 800,
        discountMinor: 400,
        netMinor: 400,
      });
      const heard = await heardSince(t, count);
      expect(heard.map((event) => event.type)).toEqual(['bill.updated']);
      expect(heard[0]?.payload).toMatchObject({ summary: { totalMinor: 1_600 } });
      const onLina = billOf(
        await discount(
          t,
          { scope: 'participant', targetId: pid(t.lina), type: 'amount', value: 200 },
          manager,
        ),
      );
      expect(card(onLina, pid(t.lina)).totalMinor).toBe(1_000);
      const onBill = billOf(await discount(t, ten, manager));
      expect(onBill.people.map((person) => person.totalMinor)).toEqual([360, 900, 0]);
      expect(staffPart(onBill).discounts.map((entry) => [entry.scope, entry.value])).toEqual([
        ['item', 5_000],
        ['participant', 200],
        ['bill', 1_000],
      ]);
      // A phone sees its card's discount and never why.
      const phone = await call(t.lina, 'GET', publicUrl(t, 'bill'));
      expect(phone.body).not.toContain('Regulars');

      // Only for what is on the bill: a dish not sent yet is not.
      for (const targetId of [draft.id, uuidv7()]) {
        const off = await discount(t, { scope: 'item', targetId, type: 'amount', value: 1 });
        expect(off.statusCode, off.body).toBe(409);
        expect(off.json()).toMatchObject({ code: 'DISCOUNT_TARGET_INVALID' });
      }
      expect((await discount(t, { ...ten, value: 10_001 })).statusCode).toBe(400);

      // After a payment it may leave money to give back, which the bill says.
      await paid(t, pid(t.rami), 360);
      const free = billOf(
        await discount(t, {
          scope: 'participant',
          targetId: pid(t.rami),
          type: 'amount',
          value: 500,
        }),
      );
      expect(card(free, pid(t.rami))).toMatchObject({ totalMinor: 0, overpaidMinor: 360 });
      expect(free.totals).toMatchObject({ dueMinor: 900, overpaidMinor: 360 });

      const last = staffPart(free).discounts.at(-1)?.id ?? '';
      expect((await removeDiscount(t, last, waiter)).statusCode).toBe(403);
      const back = billOf(await removeDiscount(t, last, manager));
      expect(card(back, pid(t.rami))).toMatchObject({ status: 'paid', overpaidMinor: 0 });
      expect(staffPart(back).discounts).toHaveLength(3);
      const settled = await version(t.sessionId);
      billOf(await removeDiscount(t, last, manager));
      expect(await version(t.sessionId)).toBe(settled);
      expect((await auditOf(last)).map((entry) => entry.action)).toEqual([
        'discount.apply',
        'discount.remove',
      ]);
      expect((await removeDiscount(t, uuidv7())).statusCode).toBe(404);
    });

    it('keeps an equal split as it was at the first payment, whoever leaves', async () => {
      const t = await table('leaver');
      await staffAdded(t, pid(t.rami), 3);
      await staffAdded(t, pid(t.lina));
      await staffAdded(t, pid(t.nour));
      billOf(await split(t, t.rami, { mode: 'equal' }));
      const parts = async () => (await staffRead(t)).people.map((person) => person.totalMinor);
      expect(await parts()).toEqual([667, 667, 666]);
      const payment = await paid(t, pid(t.rami), 667);
      const left = await call(t.nour, 'POST', publicUrl(t, 'participants/me/leave'));
      expect(left.statusCode, left.body).toBe(200);
      expect(await parts()).toEqual([667, 667, 666]);
      // Lina pays Nour's part too, and nobody owes anything.
      const all = billOf(
        await pay(t, {
          method: 'omt',
          allocations: [part(pid(t.lina), 667), part(pid(t.nour), 666)],
          payerParticipantId: pid(t.lina),
        }),
      );
      expect(all.totals).toMatchObject({ dueMinor: 0, overpaidMinor: 0 });

      // Rami's payment voided: theirs is due again, and Nour's part stays, since it is paid.
      const voided = billOf(await voidPayment(t, payment));
      expect(voided.people.map((person) => person.dueMinor)).toEqual([667, 0, 0]);
      // With no payment at all the split is between those still here.
      billOf(await voidPayment(t, staffPart(all).payments.at(-1)?.id ?? ''));
      expect(await parts()).toEqual([1_000, 1_000, 0]);
    });

    it('takes no payment, void or discount after the table closed (E10), nor for another restaurant', async () => {
      const t = await table('closed');
      await staffAdded(t, pid(t.rami));
      const id = await paid(t, pid(t.rami), 100);
      const ten = { scope: 'bill', type: 'percent', value: 1_000 };
      const off = staffPart(billOf(await discount(t, ten))).discounts[0]?.id ?? '';

      const other = await table('closed-other');
      const theirs = base(other.rid);
      const one = { method: 'card', allocations: [part(pid(t.rami), 1)] };
      for (const res of [
        await other.client.post(`${theirs}/sessions/${t.sessionId}/payments`, one, key()),
        await other.client.post(`${theirs}/payments/${id}/void`, { reason: 'Mine' }, key()),
        await other.client.delete(`${theirs}/discounts/${off}`, key()),
      ]) {
        expect(res.statusCode, res.body).toBe(404);
      }
      expect((await pay(t, one, await member(t, 'kitchen'))).statusCode).toBe(403);

      const closed = await t.client.post(
        staffUrl(t, 'close'),
        { force: true, reason: 'Left' },
        key(),
      );
      expect(closed.statusCode, closed.body).toBe(200);
      for (const res of [
        await pay(t, one),
        await voidPayment(t, id),
        await discount(t, ten),
        await removeDiscount(t, off),
      ]) {
        expect(res.statusCode, res.body).toBe(410);
        expect(res.json()).toMatchObject({ code: 'SESSION_CLOSED' });
      }
      const [row] = await query<{ voided_at: Date | null }>(
        'select voided_at from payments where id = $1',
        [id],
      );
      expect(row?.voided_at).toBeNull();
    });

    // ── Closing and receipts (P5-T04.a, ADR-073) ──────────────────────────────────────────────

    const close = (
      t: Table,
      body: Record<string, unknown> = {},
      client: TestBrowser = t.client,
      k = key(),
    ) => client.post(staffUrl(t, 'close'), body, k);
    const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;

    /** The person's own receipt link, as their phone asks for it. */
    async function receiptLink(t: Table, who: Phone): Promise<string | null> {
      const res = await call(who, 'GET', publicUrl(t, 'receipt'));
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      return res.json<MyReceipt>().receiptUrl;
    }

    /** Opens a receipt link the way anybody holding it would: no cookie, no sign-in. */
    async function openReceipt(link: string | null) {
      if (link === null) throw new Error('no receipt link');
      expect(link).toMatch(/^http:\/\/localhost:3000\/receipt\/[A-Za-z0-9_-]{86}$/);
      const token = link.slice(link.lastIndexOf('/') + 1);
      return app.inject({
        method: 'GET',
        url: `/v1/public/receipts/${token}`,
        headers: { origin: DINER },
        remoteAddress: randomIp(),
      });
    }

    function receiptFrom(res: { statusCode: number; body: string }): Receipt {
      expect(res.statusCode, res.body).toBe(200);
      const sent = JSON.parse(res.body) as Receipt;
      expect(receiptSchema.parse(sent)).toEqual(sent);
      return sent;
    }

    const sessionRow = async (t: Table) =>
      (
        await query<{ status: string; force_closed: boolean; close_reason: string | null }>(
          'select status::text, force_closed, close_reason from table_sessions where id = $1',
          [t.sessionId],
        )
      )[0];
    const snapshots = (t: Table) =>
      query<{ data: unknown; total_minor: string; currency: string; lbp_rate: number }>(
        'select data, total_minor, currency::text, lbp_rate from bill_snapshots where session_id = $1',
        [t.sessionId],
      );

    it('closes only once everybody’s part is paid, or when a manager says why not', async () => {
      const t = await table('close-due');
      const waiter = await member(t, 'staff');
      const manager = await member(t, 'manager');
      await staffAdded(t, pid(t.rami), 2);
      await staffAdded(t, pid(t.lina));
      await paid(t, pid(t.rami), 500);
      const before = { version: await version(t.sessionId), events: await eventCount(t) };

      const refused = await close(t, {}, waiter);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({
        code: 'BALANCE_DUE',
        dueMinor: 700,
        currency: 'USD',
        people: [
          { participantId: pid(t.rami), dueMinor: 300 },
          { participantId: pid(t.lina), dueMinor: 400 },
        ],
      });
      // A waiter cannot force it, and a manager must say why.
      const why = { force: true, reason: 'They left without paying' };
      expect((await close(t, why, waiter)).statusCode).toBe(403);
      expect((await close(t, { force: true }, manager)).statusCode).toBe(400);
      expect((await close(t, { reason: 'No force' }, manager)).statusCode).toBe(400);
      expect(await sessionRow(t)).toMatchObject({ status: 'open' });
      expect(await snapshots(t)).toEqual([]);
      expect({ version: await version(t.sessionId), events: await eventCount(t) }).toEqual(before);

      const k = key();
      const forced = await close(t, why, manager, k);
      expect(forced.statusCode, forced.body).toBe(200);
      // Sent twice, it is one close.
      const again = await close(t, why, manager, k);
      expect(again.statusCode).toBe(200);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(await sessionRow(t)).toEqual({
        status: 'closed',
        force_closed: true,
        close_reason: 'They left without paying',
      });
      const audit = (await auditOf(t.sessionId)).at(-1);
      expect(audit).toMatchObject({
        action: 'session.force_close',
        after: { dueMinor: 700, totalMinor: 1_200, reason: 'They left without paying' },
      });
      // The bill is kept as it stood, with what stayed unpaid.
      const [kept] = await snapshots(t);
      expect(kept).toMatchObject({ total_minor: '1200', currency: 'USD', lbp_rate: 89_500 });
      expect(billDocumentSchema.parse(kept?.data).bill).toMatchObject({
        totalMinor: 1_200,
        paidMinor: 500,
        dueMinor: 700,
      });
      // Lina's receipt says it was not paid.
      const lina = receiptFrom(await openReceipt(await receiptLink(t, t.lina)));
      expect(lina).toMatchObject({ status: 'unpaid', totalMinor: 400, dueMinor: 400 });
    });

    it('keeps a paid table’s bill for good and gives each phone its own receipt', async () => {
      const t = await table('close-paid');
      const manager = await member(t, 'manager');
      await staffAdded(t, pid(t.rami), 2);
      await staffAdded(t, pid(t.lina));
      expect(await receiptLink(t, t.rami)).toBeNull();
      expect(await receiptLink(t, t.nour)).toBeNull();

      // Rami pays for himself and Lina. Both can open their receipt before the table closes.
      const both = await pay(t, {
        method: 'card',
        allocations: [part(pid(t.rami), 800), part(pid(t.lina), 400)],
        payerParticipantId: pid(t.rami),
        externalReference: 'SLIP-774821',
        tipMinor: 100,
      });
      expect(both.statusCode, both.body).toBe(200);
      const linaLink = await receiptLink(t, t.lina);
      const early = receiptFrom(await openReceipt(linaLink));
      expect(early).toMatchObject({
        restaurant: {
          name: { en: 'Beit Tayta' },
          timezone: 'Asia/Beirut',
          defaultLocale: 'en',
        },
        table: { label: '5' },
        displayName: 'Lina',
        closedAt: null,
        lines: [{ quantity: 1, name: { en: 'Hummus' }, weight: 1, totalWeight: 1 }],
        totalMinor: 400,
        secondary: { currency: 'LBP', minor: 360_000 },
        status: 'covered_by',
        coveredBy: ['Rami'],
      });

      const since = await eventCount(t);
      // A manager's reason with nothing left to pay is an ordinary close.
      const closed = await close(t, { force: true, reason: 'In a hurry' }, manager);
      expect(closed.statusCode, closed.body).toBe(200);
      expect(await sessionRow(t)).toEqual({
        status: 'closed',
        force_closed: false,
        close_reason: null,
      });

      // Each phone hears its own link alone; staff and the kitchen hear none.
      const ramiLink = await receiptLink(t, t.rami);
      const heard = await heardSince(t, since);
      expect(heard.map(({ type, room, payload }) => [type, room, payload.receiptUrls])).toEqual([
        ['session.closed', [realtimeRooms.participant(pid(t.rami))], [ramiLink]],
        ['session.closed', [realtimeRooms.participant(pid(t.lina))], [linaLink]],
        ['session.closed', [realtimeRooms.participant(pid(t.nour))], []],
        [
          'session.closed',
          [realtimeRooms.restaurantStaff(t.rid), realtimeRooms.restaurantKitchen(t.rid)],
          [],
        ],
      ]);
      expect(new Set(heard.map((event) => event.payload.sessionVersion)).size).toBe(1);

      // The link stays the same and is final now. What changes later changes nothing in it.
      const [kept] = await snapshots(t);
      expect(JSON.stringify(kept?.data)).not.toContain('SLIP');
      const final = receiptFrom(await openReceipt(linaLink));
      expect(final).toEqual({ ...early, closedAt: final.closedAt });
      expect(final.closedAt).not.toBeNull();
      await setRate(t, 100_000);
      const renamed = await t.client.patch(base(t.rid), { name: { en: 'Another Name' } }, key());
      expect(renamed.statusCode, renamed.body).toBe(200);
      await query('update dining_tables set label = $2 where id = $1', [t.t5.id, '55']);
      expect(receiptFrom(await openReceipt(linaLink))).toEqual(final);
      // Only the language it opens in follows the restaurant (the owner, 2026-12-24).
      const arabic = await t.client.patch(base(t.rid), { defaultLocale: 'ar' }, key());
      expect(arabic.statusCode, arabic.body).toBe(200);
      expect(receiptFrom(await openReceipt(linaLink))).toEqual({
        ...final,
        restaurant: { ...final.restaurant, defaultLocale: 'ar' },
      });
      expect(await snapshots(t)).toEqual([kept]);
      // Nobody can write it again: not a second one, nor over the first.
      const runtimeDb = createDb({ url: database.urls.runtime, max: 1 });
      try {
        await expect(
          runtimeDb.pool.query('update bill_snapshots set total_minor = 0'),
        ).rejects.toThrow(/permission denied/);
      } finally {
        await runtimeDb.close();
      }

      // A phone that slept through the close still finds its receipt; Nour had nothing.
      expect(await receiptLink(t, t.lina)).toBe(linaLink);
      expect(await receiptLink(t, t.nour)).toBeNull();
      expect((await call(t.nour, 'GET', publicUrl(t, 'bill'))).statusCode).toBe(410);
    });

    it('opens a receipt for its link alone, for 30 days, and shows nobody else’s dishes', async () => {
      const t = await table('receipt', 'diner_direct');
      const salad = await add(t, t.rami, 'fattoush');
      const shared = await add(t, t.rami, 'hummus');
      const res = await call(t.rami, 'PUT', publicUrl(t, `items/${shared.id}/shares`), {
        shares: [part(pid(t.rami), 0), part(pid(t.lina), 0)].map(({ participantId }) => ({
          participantId,
          weight: 1,
        })),
      });
      expect(res.statusCode, res.body).toBe(200);
      expect((await send(t, t.rami, { mode: 'mine' })).statusCode).toBe(201);
      await paid(t, pid(t.lina), 200);

      const link = await receiptLink(t, t.lina);
      const sent = await openReceipt(link);
      const lina = receiptFrom(sent);
      expect(lina.lines).toEqual([
        {
          quantity: 1,
          name: { en: 'Hummus' },
          variantName: null,
          options: [],
          weight: 1,
          totalWeight: 2,
          amountMinor: 200,
        },
      ]);
      expect(sent.headers['cache-control']).toBe('no-store');
      for (const hidden of ['Fattoush', 'Rami', salad.id, pid(t.lina), t.sessionId]) {
        expect(sent.body).not.toContain(hidden);
      }
      // Their part of the 11 % that the prices hold: $0.99 of the bill's $10.00.
      expect(lina).toMatchObject({ taxMinor: 20, taxInclusive: true, totalMinor: 200 });

      // Rami still owes, so his phone gets no link; a made-up or changed token opens nothing.
      expect(await receiptLink(t, t.rami)).toBeNull();
      const token = (link ?? '').split('/').at(-1) ?? '';
      const other = token.startsWith('A') ? 'B' : 'A';
      for (const wrong of ['nonsense', other + token.slice(1), token.slice(0, -2) + 'zz']) {
        const none = await app.inject({ method: 'GET', url: `/v1/public/receipts/${wrong}` });
        expect(none.statusCode, wrong).toBe(404);
        expect(code(none)).toBe('NOT_FOUND');
      }

      // A payment taken back is taken back on the receipt too, while the table is open.
      const manager = await member(t, 'manager');
      const id = staffPart(await staffRead(t)).payments[0]?.id ?? '';
      expect((await voidPayment(t, id, manager)).statusCode).toBe(200);
      expect(receiptFrom(await openReceipt(link))).toMatchObject({
        status: 'unpaid',
        paidMinor: 0,
      });

      const closed = await close(t, { force: true, reason: 'On the house' }, manager);
      expect(closed.statusCode, closed.body).toBe(200);
      const age = (days: string) =>
        query(`update table_sessions set closed_at = now() - $2::interval where id = $1`, [
          t.sessionId,
          days,
        ]);
      await age('29 days 23 hours');
      expect((await openReceipt(link)).statusCode).toBe(200);
      await age('30 days 1 minute');
      expect((await openReceipt(link)).statusCode).toBe(404);
    });

    it('asks staff to give back what someone paid too much before it closes', async () => {
      const t = await table('overpaid');
      const added = await staffAdded(t, pid(t.rami));
      await staffAdded(t, pid(t.rami));
      await paid(t, pid(t.rami), 800);
      const voided = await t.client.post(
        `${base(t.rid)}/session-items/${added.item.id}/void`,
        { reason: 'Never came' },
        key(),
      );
      expect(voided.statusCode, voided.body).toBe(200);

      const refused = await close(t);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toMatchObject({
        code: 'MONEY_TO_RETURN',
        overpaidMinor: 400,
        currency: 'USD',
        people: [{ participantId: pid(t.rami), overpaidMinor: 400 }],
      });
      const closed = await close(t, { overpaidReturned: true }, await member(t, 'staff'));
      expect(closed.statusCode, closed.body).toBe(200);
      expect((await auditOf(t.sessionId)).at(-1)).toMatchObject({
        action: 'session.close',
        after: { overpaidReturnedMinor: 400 },
      });
      expect(receiptFrom(await openReceipt(await receiptLink(t, t.rami)))).toMatchObject({
        totalMinor: 400,
        paidMinor: 400,
        status: 'paid',
      });
    });

    it('names nobody else where each phone orders alone (ADR-067), and says VAT added on top', async () => {
      const t = await table('receipt-solo', 'diner_direct', false);
      const vat = await t.client.patch(
        base(t.rid),
        { taxRateBps: 1_100, taxInclusive: false },
        key(),
      );
      expect(vat.statusCode, vat.body).toBe(200);
      await staffAdded(t, pid(t.lina));
      await staffAdded(t, pid(t.nour));
      const covered = await pay(t, {
        method: 'card',
        allocations: [part(pid(t.lina), 444), part(pid(t.nour), 444)],
        payerParticipantId: pid(t.nour),
      });
      expect(covered.statusCode, covered.body).toBe(200);
      const since = await eventCount(t);
      expect((await close(t)).statusCode).toBe(200);
      const lina = await openReceipt(await receiptLink(t, t.lina));
      expect(receiptFrom(lina)).toMatchObject({
        status: 'covered_by',
        coveredBy: [],
        subtotalMinor: 400,
        serviceMinor: 0,
        taxMinor: 44,
        taxInclusive: false,
        totalMinor: 444,
      });
      expect(lina.body).not.toContain('Nour');
      // No event tells the whole table: a link would open another person's receipt.
      for (const event of await heardSince(t, since)) {
        expect(event.room).not.toContain(realtimeRooms.session(t.sessionId));
        expect((event.payload.receiptUrls as string[]).length).toBeLessThanOrEqual(1);
      }
    });

    it('prints the whole bill for staff, open and closed, in English and Arabic', async () => {
      const t = await table('receipt-pdf');
      await staffAdded(t, pid(t.rami));
      const pdf = async (lang = '', client: TestBrowser = t.client) =>
        client.get(staffUrl(t, `receipt.pdf${lang}`));
      const waiter = await member(t, 'staff');
      const open = await pdf('', waiter);
      expect(open.statusCode, open.body).toBe(200);
      expect(open.headers['content-type']).toBe('application/pdf');
      expect(open.headers['cache-control']).toBe('no-store');
      expect(open.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect((await pdf('', await member(t, 'kitchen'))).statusCode).toBe(403);
      expect((await pdf('?lang=fr')).statusCode).toBe(400);
      const other = await table('receipt-pdf-other');
      const theirs = `${base(other.rid)}/sessions/${t.sessionId}/receipt.pdf`;
      expect((await other.client.get(theirs)).statusCode).toBe(404);

      await paid(t, pid(t.rami), 400);
      expect((await close(t)).statusCode).toBe(200);
      const closed = await pdf('?lang=ar', waiter);
      expect(closed.statusCode, closed.body).toBe(200);
      expect(closed.rawPayload.toString('latin1')).toContain('/FontFile2');
    });

    // ── The security review of Phase 5 (docs/SECURITY_REVIEW_P5.md) ────────────────────────────

    it('limits how often one person changes the split or their note, so the others can still read', async () => {
      const t = await table('limit-changes');
      await staffAdded(t, pid(t.rami));
      await staffAdded(t, pid(t.lina));
      const modes = ['equal', 'by_person'] as const;
      for (let change = 0; change < 10; change += 1) {
        const mode = modes[change % 2] ?? 'equal';
        billOf(await split(t, t.rami, { mode }));
        // The same choice again changes nothing and costs nothing.
        billOf(await split(t, t.rami, { mode }));
      }
      const before = { version: await version(t.sessionId), events: await eventCount(t) };
      for (const over of [
        await split(t, t.rami, { mode: 'equal' }),
        await payFor(t, t.rami, [pid(t.lina)]),
      ]) {
        expect(over.statusCode, over.body).toBe(429);
        expect(over.json()).toMatchObject({ code: 'RATE_LIMITED' });
        expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
      }
      expect({ version: await version(t.sessionId), events: await eventCount(t) }).toEqual(before);
      // Nobody else pays for it: Lina's phone, on the same Wi-Fi, and staff go on.
      billOf(
        await call({ ...t.lina, ip: t.rami.ip }, 'POST', publicUrl(t, 'payment-notes'), {
          payForParticipantIds: [pid(t.lina)],
        }),
      );
      billOf(await staffSplit(t, { mode: 'equal' }));
    });

    it('takes no amount from a phone, and from staff only whole ones of the right size', async () => {
      const t = await table('amounts');
      await staffAdded(t, pid(t.rami), 2);
      const before = { version: await version(t.sessionId), events: await eventCount(t) };
      const custom = [part(pid(t.rami), 1)];
      for (const res of [
        await split(t, t.rami, { mode: 'custom', customAmounts: custom }),
        await split(t, t.rami, { mode: 'equal', totalMinor: 1 }),
        await call(t.rami, 'POST', publicUrl(t, 'payment-notes'), {
          payForParticipantIds: [pid(t.rami)],
          amountMinor: 1,
        }),
        ...(await Promise.all(
          [0, -1, 0.5, 1e10, '100', null].map((amountMinor) =>
            pay(t, { method: 'card', allocations: [{ participantId: pid(t.rami), amountMinor }] }),
          ),
        )),
        await pay(t, {
          method: 'card',
          allocations: [part(pid(t.rami), 1), part(pid(t.rami), 1)],
        }),
        // What the bill came to, the rate and who recorded it are the server's to say.
        ...(await Promise.all(
          [
            { amountMinor: 800 },
            { lbpRate: 1 },
            { recordedByUserId: uuidv7() },
            { tipMinor: -1 },
          ].map((extra) =>
            pay(t, { method: 'card', allocations: [part(pid(t.rami), 1)], ...extra }),
          ),
        )),
        await discount(t, { scope: 'bill', type: 'amount', value: -500 }),
        await discount(t, { scope: 'bill', type: 'amount', value: 0.5 }),
        await staffSplit(t, { mode: 'custom', customAmounts: [part(pid(t.rami), -800)] }),
      ]) {
        expect(res.statusCode, res.body).toBe(400);
        expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
      // A phone has no payment, discount, void or close of its own.
      for (const path of ['payments', 'discounts', 'close', 'reopen']) {
        expect((await call(t.rami, 'POST', publicUrl(t, path), {})).statusCode, path).toBe(404);
        const asStaff = await call(t.rami, 'POST', staffUrl(t, path), {});
        expect([401, 403], path).toContain(asStaff.statusCode);
      }
      expect({ version: await version(t.sessionId), events: await eventCount(t) }).toEqual(before);
      expect((await staffRead(t)).totals).toMatchObject({ totalMinor: 800, paidMinor: 0 });
    });

    it('records one payment for one key sent twice at once, and never beside a close', async () => {
      const t = await table('at-once');
      await staffAdded(t, pid(t.rami), 2);
      const half = { method: 'card', allocations: [part(pid(t.rami), 300)] };
      const same = key();
      const twice = await Promise.all([pay(t, half, t.client, same), pay(t, half, t.client, same)]);
      expect(twice.some((res) => res.statusCode === 200)).toBe(true);
      for (const res of twice) {
        if (res.statusCode !== 200) expect(code(res)).toBe('IDEMPOTENCY_IN_PROGRESS');
      }
      expect((await staffRead(t)).totals).toMatchObject({ paidMinor: 300, dueMinor: 500 });
      // The key of one payment says nothing of another.
      const other = await pay(
        t,
        { method: 'card', allocations: [part(pid(t.rami), 200)] },
        t.client,
        same,
      );
      expect(code(other)).toBe('IDEMPOTENCY_MISMATCH');

      // A payment, a discount and a forced close together: whatever came first, the bill that is
      // kept counts exactly the payments and discounts on record.
      const manager = await member(t, 'manager');
      const [payment, off, closed] = await Promise.all([
        pay(t, { method: 'card', allocations: [part(pid(t.rami), 100)] }),
        discount(t, { scope: 'bill', type: 'amount', value: 50 }, manager),
        close(t, { force: true, reason: 'Left' }, manager),
      ]);
      expect(closed.statusCode, closed.body).toBe(200);
      for (const res of [payment, off]) expect([200, 410]).toContain(res.statusCode);
      const [kept] = await snapshots(t);
      const paidMinor = payment.statusCode === 200 ? 400 : 300;
      const totalMinor = off.statusCode === 200 ? 750 : 800;
      expect(billDocumentSchema.parse(kept?.data).bill).toMatchObject({
        totalMinor,
        paidMinor,
        dueMinor: totalMinor - paidMinor,
      });
      const [row] = await query<{ paid: string }>(
        'select sum(amount_minor)::text as paid from payments where session_id = $1',
        [t.sessionId],
      );
      expect(Number(row?.paid)).toBe(paidMinor);
    });

    it('finds nothing of a table under another restaurant of the same organisation', async () => {
      const t = await table('sister');
      await staffAdded(t, pid(t.rami));
      const id = await paid(t, pid(t.rami), 100);
      const ten = { scope: 'bill', type: 'percent', value: 1_000 };
      const off = staffPart(billOf(await discount(t, ten))).discounts[0]?.id ?? '';
      const made = await t.client.post(
        '/v1/restaurants',
        { name: { en: 'Sister' }, slug: nextSlug() },
        key(),
      );
      expect(made.statusCode, made.body).toBe(201);
      // Row Level Security lets the owner see both, so only the route's own check stands here.
      const sister = { ...t, rid: made.json<{ id: string }>().id };
      const before = { version: await version(t.sessionId), events: await eventCount(t) };
      for (const res of [
        await sister.client.get(staffUrl(sister, 'bill')),
        await sister.client.get(staffUrl(sister, 'receipt.pdf')),
        await staffPost(sister, 'bill-request'),
        await staffPost(sister, 'reopen'),
        await staffSplit(sister, { mode: 'equal' }),
        await pay(sister, { method: 'card', allocations: [part(pid(t.rami), 1)] }),
        await voidPayment(sister, id),
        await discount(sister, ten),
        await removeDiscount(sister, off),
        await close(sister, { force: true, reason: 'Mine' }),
        await sister.client.post(
          staffUrl(sister, `participants/${pid(t.rami)}/reopen`),
          undefined,
          key(),
        ),
      ]) {
        expect(res.statusCode, res.body).toBe(404);
      }
      expect({ version: await version(t.sessionId), events: await eventCount(t) }).toEqual(before);
      expect(await readDay(sister)).toMatchObject({ tables: 0 });
    });

    it('tells a phone that orders alone nothing of another’s bill, whatever staff do to it', async () => {
      const t = await table('alone', 'diner_with_approval', false);
      const { item } = await staffAdded(t, pid(t.rami), 3);
      await staffAdded(t, pid(t.lina));
      const count = await eventCount(t);
      const shown = await readBill(t, t.lina);

      billOf(await askBill(t, t.rami));
      billOf(await discount(t, { scope: 'item', targetId: item.id, type: 'amount', value: 77 }));
      billOf(await discount(t, { scope: 'participant', targetId: pid(t.rami), type: 'percent', value: 500 })); // prettier-ignore
      const payment = await paid(t, pid(t.rami), 333);
      billOf(await voidPayment(t, payment));
      await paid(t, pid(t.rami), 444);
      billOf(
        await t.client.post(staffUrl(t, `participants/${pid(t.rami)}/reopen`), undefined, key()),
      );

      const linas = [realtimeRooms.session(t.sessionId), realtimeRooms.participant(pid(t.lina))];
      const heard = (await heardSince(t, count)).filter((event) =>
        event.room.some((room) => linas.includes(room)),
      );
      expect(heard.length).toBeGreaterThan(0);
      for (const event of heard) {
        const text = JSON.stringify(event);
        expect(text).not.toContain(pid(t.rami));
        expect(text).not.toContain(item.id);
        expect(event.type).toBe('bill.updated');
        expect(event.payload.summary).toMatchObject({ totalMinor: 400, paidMinor: 0 });
      }
      const now = await readBill(t, t.lina);
      expect({ ...now, session: null, money: null }).toEqual({
        ...shown,
        session: null,
        money: null,
      });
      expect(JSON.stringify([now, await state(t, t.lina)])).not.toContain(pid(t.rami));
    });

    // ── The daily report (P5-T05.a, ADR-074) ──────────────────────────────────────────────────

    const reportUrl = (t: Table, path = 'daily') => `${base(t.rid)}/reports/${path}`;

    async function readDay(t: Table, date?: string, client: TestBrowser = t.client) {
      const res = await client.get(reportUrl(t, date ? `daily?date=${date}` : 'daily'));
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const sent = JSON.parse(res.body) as DailyReport;
      expect(dailyReportSchema.parse(sent)).toEqual(sent);
      return sent;
    }

    /** One more phone, alone at table 7 of the same restaurant. */
    async function secondTable(t: Table): Promise<Table> {
      const karim = await phone();
      const joined = await join(karim, t.t7.qrToken, 'Karim');
      expect(joined.statusCode, joined.body).toBe(201);
      return { ...t, sessionId: joined.json<JoinTableResult>().session.id, rami: karim };
    }

    /** As if the table had closed at another moment: only a test can say so. */
    const closedAt = (t: Table, moment: string) =>
      query('update bill_snapshots set closed_at = $2 where session_id = $1', [
        t.sessionId,
        moment,
      ]);

    it('adds up a day’s tables with their payments, and agrees with what was kept', async () => {
      const t = await table('report');
      const manager = await member(t, 'manager');
      const usd = (amount: number) => ({ currency: 'USD', amount });
      const lbp = (amount: number) => ({ currency: 'LBP', amount });

      // Table 5: Rami's $8 in dollars with some change in pounds, Lina's $4 in pounds; Nour had
      // nothing. A dish that never came and a payment taken back.
      await staffAdded(t, pid(t.rami), 2);
      await staffAdded(t, pid(t.lina));
      const never = await staffAdded(t, pid(t.nour));
      const voided = await t.client.post(
        `${base(t.rid)}/session-items/${never.item.id}/void`,
        { reason: 'Never came' },
        key(),
      );
      expect(voided.statusCode, voided.body).toBe(200);
      const mistake = await paid(t, pid(t.rami), 100);
      expect((await voidPayment(t, mistake, manager)).statusCode).toBe(200);
      for (const cash of [
        {
          allocations: [part(pid(t.rami), 800)],
          tendered: [usd(2_000)],
          changeGiven: [usd(1_100), lbp(90_000)],
        },
        { allocations: [part(pid(t.lina), 400)], tendered: [lbp(360_000)] },
      ]) {
        const res = await pay(t, { method: 'cash', ...cash });
        expect(res.statusCode, res.body).toBe(200);
      }
      expect((await close(t)).statusCode).toBe(200);

      // Table 7: $12 less a quarter, $5 of it paid with a tip, and Karim left without the rest.
      const late = await secondTable(t);
      await staffAdded(late, pid(late.rami), 3);
      const quarter = await discount(late, { scope: 'bill', type: 'percent', value: 2_500 });
      expect(quarter.statusCode, quarter.body).toBe(200);
      const some = await pay(late, {
        method: 'whish',
        allocations: [part(pid(late.rami), 500)],
        tipMinor: 200,
        externalReference: 'WHISH-445566',
      });
      expect(some.statusCode, some.body).toBe(200);
      const forced = await close(late, { force: true, reason: 'Left without paying' }, manager);
      expect(forced.statusCode, forced.body).toBe(200);

      // Another restaurant, the same evening.
      const other = await table('report-other');
      await staffAdded(other, pid(other.rami), 5);
      await paid(other, pid(other.rami), 2_000);
      expect((await close(other)).statusCode).toBe(200);

      // 22:00, and 01:30 the next morning, which is still the same evening.
      await closedAt(t, '2026-11-20T20:00:00.000Z');
      await closedAt(late, '2026-11-20T23:30:00.000Z');
      await closedAt(other, '2026-11-20T20:00:00.000Z');

      const report = await readDay(t, '2026-11-20', manager);
      expect(report).toEqual({
        date: '2026-11-20',
        timezone: 'Asia/Beirut',
        from: '2026-11-20T03:00:00.000Z',
        to: '2026-11-21T03:00:00.000Z',
        tables: 2,
        covers: 4,
        averagePeople: 2,
        dishesSold: 6,
        voidedDishes: 1,
        voidedPayments: 1,
        money: [
          {
            currency: 'USD',
            itemsMinor: 2_400,
            discountMinor: 300,
            subtotalMinor: 2_100,
            serviceMinor: 0,
            addedTaxMinor: 0,
            totalMinor: 2_100,
            paidMinor: 1_700,
            returnedMinor: 0,
            unsettledMinor: 400,
            unsettledTables: 1,
            tipMinor: 200,
            methods: [
              { method: 'cash', payments: 2, amountMinor: 1_200, tipMinor: 0 },
              { method: 'whish', payments: 1, amountMinor: 500, tipMinor: 200 },
            ],
            voidedDishesMinor: 400,
            voidedPaymentsMinor: 100,
          },
        ],
        cash: [
          { currency: 'USD', receivedMinor: 2_000, changeMinor: 1_100, keptMinor: 900 },
          { currency: 'LBP', receivedMinor: 360_000, changeMinor: 90_000, keptMinor: 270_000 },
        ],
        lbpRates: [89_500],
      });

      // It agrees with the rows it was made from, added up by the database.
      const [kept] = await query<{ total: string; paid: string; due: string }>(
        `select sum(total_minor) as total, sum((data->'bill'->>'paidMinor')::int) as paid,
                sum((data->'bill'->>'dueMinor')::int) as due
           from bill_snapshots where restaurant_id = $1`,
        [t.rid],
      );
      const [money] = await query<{ paid: string; tips: string }>(
        `select sum(amount_minor) as paid, sum(tip_minor) as tips
           from payments where restaurant_id = $1 and voided_at is null`,
        [t.rid],
      );
      expect(kept).toEqual({ total: '2100', paid: '1700', due: '400' });
      expect(money).toEqual({ paid: '1700', tips: '200' });

      // The file: a row for each payment and the totals, and nobody's name or reference.
      const file = await manager.get(reportUrl(t, 'daily.csv?date=2026-11-20'));
      expect(file.statusCode, file.body).toBe(200);
      expect(file.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="daily-report-2026-11-20.csv"',
      );
      const lines = file.body.split('\r\n');
      const cells = lines.slice(1, lines.indexOf('')).map((line) => line.split(',').slice(1));
      expect(cells).toEqual([
        ['5', 'card', 'USD', '100', '0', '', '', '89500', 'yes'],
        ['5', 'cash', 'USD', '800', '0', '900', '-90000', '89500', 'no'],
        ['5', 'cash', 'USD', '400', '0', '0', '360000', '89500', 'no'],
        ['7', 'whish', 'USD', '500', '200', '', '', '89500', 'no'],
      ]);
      expect(lines).toContain('total_minor,2100,USD');
      expect(lines).toContain('unsettled_minor,400,USD');
      expect(file.body).not.toMatch(/Rami|Lina|Nour|Karim|WHISH|Left without/);
    });

    it('starts a day at 05:00, shows only the restaurant’s own, and is for managers and owners', async () => {
      const t = await table('report-day');
      const other = await table('report-day-other');
      await staffAdded(t, pid(t.rami));
      await paid(t, pid(t.rami), 400);
      // A table that is still open is not in the day.
      expect(await readDay(t)).toMatchObject({ tables: 0, money: [{ totalMinor: 0 }] });
      expect((await close(t)).statusCode).toBe(200);
      const today = await readDay(t);
      expect(today).toMatchObject({ tables: 1, money: [{ totalMinor: 400, paidMinor: 400 }] });
      expect(Date.parse(today.from)).toBeLessThanOrEqual(Date.now());
      expect(await readDay(t, today.date)).toEqual(today);
      expect(await readDay(other)).toMatchObject({ tables: 0, money: [{ totalMinor: 0 }] });

      const tablesOn = async (date: string) => (await readDay(t, date)).tables;
      await closedAt(t, '2026-11-20T02:59:59.999Z');
      expect([await tablesOn('2026-11-19'), await tablesOn('2026-11-20')]).toEqual([1, 0]);
      await closedAt(t, '2026-11-20T03:00:00.000Z');
      expect([await tablesOn('2026-11-19'), await tablesOn('2026-11-20')]).toEqual([0, 1]);

      const waiter = await member(t, 'staff');
      const cook = await member(t, 'kitchen');
      for (const path of ['daily', 'daily.csv']) {
        expect((await waiter.get(reportUrl(t, path))).statusCode).toBe(403);
        expect((await cook.get(reportUrl(t, path))).statusCode).toBe(403);
        expect((await other.client.get(reportUrl(t, path))).statusCode).toBe(404);
        for (const wrong of ['date=2026-02-30', 'date=yesterday', 'day=2026-11-20']) {
          expect((await t.client.get(reportUrl(t, `${path}?${wrong}`))).statusCode, wrong).toBe(
            400,
          );
        }
      }
    });
  },
);
