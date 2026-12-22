import { type NestFastifyApplication } from '@nestjs/platform-fastify';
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
  return `shares-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  cookie: string;
  ip: string;
  token?: string;
  participantId?: string;
}

const ids = (who: Phone) => {
  if (!who.participantId) throw new Error('this phone has not joined');
  return who.participantId;
};

describe.skipIf(!runtime.ready)('shared lines at a table (P4-T06, ADR-062)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  let deviceSecret: string;
  const mailer = new MemoryMailer();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });
  const base = (rid: string) => `/v1/restaurants/${rid}`;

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
    return { cookie: `rm_dev=${signDinerDevice(deviceId, deviceSecret)}`, ip };
  }

  async function join(who: Phone, qrToken: string, displayName: string) {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/public/tables/${qrToken}/join`,
      headers: { origin: DINER, cookie: who.cookie, 'content-type': 'application/json' },
      payload: { displayName, locale: 'en' },
      remoteAddress: who.ip,
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json<JoinTableResult>();
    who.token = body.token;
    who.participantId = body.participant.id;
    return body;
  }

  const call = (
    who: Phone,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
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

  /**
   * A published menu with hummus, two tables; Rami (host), Nour and Lina at table 5 and Sami at
   * table 9; Rami's hummus as a draft.
   */
  async function table(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    expect(
      (await client.post('/v1/organizations', { name: `${label} House` }, key())).statusCode,
    ).toBe(201);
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
    const mezze = await made<{ id: string }>('categories', { name: { en: 'Mezze' } });
    const hummus = await made<MenuItemView>('items', {
      categoryId: mezze.id,
      name: { en: 'Hummus', ar: 'حمص' },
      basePriceMinor: 450,
    });
    const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const t5 = await made<DiningTableView>('tables', { label: '5' });
    const t9 = await made<DiningTableView>('tables', { label: '9' });

    const rami = await phone();
    const nour = await phone();
    const lina = await phone();
    const sami = await phone();
    const sessionId = (await join(rami, t5.qrToken, 'Rami')).session.id;
    await join(nour, t5.qrToken, 'Nour');
    await join(lina, t5.qrToken, 'Lina');
    await join(sami, t9.qrToken, 'Sami');

    const added = await call(rami, 'POST', `/v1/public/sessions/${sessionId}/items`, {
      menuItemId: hummus.id,
      quantity: 1,
    });
    expect(added.statusCode, added.body).toBe(201);
    const itemId = added.json<SessionItemResult>().item.id;
    const sharesUrl = `/v1/public/sessions/${sessionId}/items/${itemId}/shares`;
    return { rid, sessionId, itemId, sharesUrl, rami, nour, lina, sami };
  }

  const version = async (sessionId: string) =>
    (
      await query<{ version: number }>('select version from table_sessions where id = $1', [
        sessionId,
      ])
    )[0]?.version;

  const itemEvents = (sessionId: string) =>
    query<{ type: string; room: string[]; payload: { item?: { shares?: unknown } } }>(
      `select type, room, payload from outbox_events
        where aggregate_id = $1 and type = 'item.upserted' order by id`,
      [sessionId],
    );

  const storedShares = (itemId: string) =>
    query<{ participant_id: string; weight: number }>(
      'select participant_id, weight from session_item_shares where session_item_id = $1 order by participant_id',
      [itemId],
    );

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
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
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('shares hummus by three, tells the table once, and every phone reads the split', async () => {
    const t = await table('three');
    const before = await version(t.sessionId);
    const eventsBefore = (await itemEvents(t.sessionId)).length;
    const res = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.lina), weight: 1 },
        { participantId: ids(t.rami), weight: 1 },
        { participantId: ids(t.nour), weight: 1 },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json<SessionItemResult>();
    expect(body.session.version).toBe((before ?? 0) + 1);
    expect(body.item.participantId).toBe(ids(t.rami));
    expect(body.item.shares).toHaveLength(3);
    expect(new Set(body.item.shares.map((share) => share.participantId))).toEqual(
      new Set([ids(t.rami), ids(t.nour), ids(t.lina)]),
    );
    expect(body.item.shares.every((share) => share.weight === 1)).toBe(true);
    expect(await version(t.sessionId)).toBe(body.session.version);

    const events = await itemEvents(t.sessionId);
    expect(events).toHaveLength(eventsBefore + 1);
    expect(events.at(-1)?.payload.item?.shares).toEqual(body.item.shares);

    // Nour's phone reads the same split from the state route.
    const state = await call(t.nour, 'GET', `/v1/public/sessions/${t.sessionId}/state`);
    expect(state.statusCode, state.body).toBe(200);
    const line = state.json<SessionState>().items.find((item) => item.id === t.itemId);
    expect(line?.shares).toEqual(body.item.shares);

    const [audit] = await query<{ before: unknown; after: { shares: unknown[] } }>(
      `select before, after from audit_logs where action = 'session_item.share' and entity_id = $1`,
      [t.itemId],
    );
    expect(audit?.before).toEqual({ shares: [] });
    expect(audit?.after.shares).toHaveLength(3);

    // The same split again, in another order and doubled, changes nothing and sends nothing.
    const again = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.nour), weight: 2 },
        { participantId: ids(t.lina), weight: 2 },
        { participantId: ids(t.rami), weight: 2 },
      ],
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<SessionItemResult>().session.version).toBe(body.session.version);
    expect(await itemEvents(t.sessionId)).toHaveLength(eventsBefore + 1);
  });

  it('keeps custom portions reduced, keeps the split through an edit, and unshares', async () => {
    const t = await table('portions');
    const custom = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.rami), weight: 4 },
        { participantId: ids(t.nour), weight: 2 },
      ],
    });
    expect(custom.statusCode, custom.body).toBe(200);
    expect(await storedShares(t.itemId)).toEqual(
      [
        { participant_id: ids(t.rami), weight: 2 },
        { participant_id: ids(t.nour), weight: 1 },
      ].sort((a, b) => (a.participant_id < b.participant_id ? -1 : 1)),
    );

    // Changing the quantity keeps who shares it.
    const edited = await call(
      t.rami,
      'PATCH',
      `/v1/public/sessions/${t.sessionId}/items/${t.itemId}`,
      {
        quantity: 3,
      },
    );
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json<SessionItemResult>().item.shares).toHaveLength(2);

    // The owner alone is no split, and an empty list stops sharing.
    const alone = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [{ participantId: ids(t.rami), weight: 3 }],
    });
    expect(alone.statusCode, alone.body).toBe(200);
    expect(alone.json<SessionItemResult>().item.shares).toEqual([]);
    expect(await storedShares(t.itemId)).toEqual([]);
    const empty = await call(t.rami, 'PUT', t.sharesUrl, { shares: [] });
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json<SessionItemResult>().item.shares).toEqual([]);
  });

  it('keeps the owner in, weights 1 to 20, each person once', async () => {
    const t = await table('rules');
    const before = await version(t.sessionId);

    const noOwner = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.nour), weight: 1 },
        { participantId: ids(t.lina), weight: 1 },
      ],
    });
    expect(noOwner.statusCode, noOwner.body).toBe(422);
    expect(noOwner.json<{ code: string }>().code).toBe('SHARE_OWNER_REQUIRED');

    for (const weight of [0, 21, 1.5]) {
      const bad = await call(t.rami, 'PUT', t.sharesUrl, {
        shares: [
          { participantId: ids(t.rami), weight: 1 },
          { participantId: ids(t.nour), weight },
        ],
      });
      expect(bad.statusCode, `weight ${String(weight)}: ${bad.body}`).toBe(400);
    }
    const twice = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.rami), weight: 1 },
        { participantId: ids(t.nour), weight: 1 },
        { participantId: ids(t.nour), weight: 2 },
      ],
    });
    expect(twice.statusCode, twice.body).toBe(400);

    const top = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.rami), weight: 1 },
        { participantId: ids(t.nour), weight: 20 },
      ],
    });
    expect(top.statusCode, top.body).toBe(200);
    expect(await version(t.sessionId)).toBe((before ?? 0) + 1);
  });

  it('lets only the owner change the split: a sharer cannot leave it', async () => {
    const t = await table('owner');
    const shared = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.rami), weight: 1 },
        { participantId: ids(t.nour), weight: 1 },
      ],
    });
    expect(shared.statusCode, shared.body).toBe(200);

    // Nour shares the hummus but cannot take herself off it, nor change it.
    const leave = await call(t.nour, 'PUT', t.sharesUrl, {
      shares: [{ participantId: ids(t.rami), weight: 1 }],
    });
    expect(leave.statusCode, leave.body).toBe(403);
    expect(leave.json<{ code: string }>().code).toBe('NOT_ITEM_OWNER');
    // Someone at another table cannot touch it at all.
    const stranger = await call(t.sami, 'PUT', t.sharesUrl, { shares: [] });
    expect([401, 403, 404]).toContain(stranger.statusCode);
    expect(await storedShares(t.itemId)).toHaveLength(2);
  });

  it('shares only with people active at this table', async () => {
    const t = await table('targets');
    const before = await version(t.sessionId);
    for (const other of [uuidv7(), ids(t.sami)]) {
      const res = await call(t.rami, 'PUT', t.sharesUrl, {
        shares: [
          { participantId: ids(t.rami), weight: 1 },
          { participantId: other, weight: 1 },
        ],
      });
      expect(res.statusCode, res.body).toBe(409);
      const problem = res.json<{ code: string; participantIds: string[] }>();
      expect(problem.code).toBe('SHARE_TARGET_INVALID');
      expect(problem.participantIds).toEqual([other]);
    }
    // Lina left the table: she can no longer be given a share.
    await query(`update session_participants set status = 'left', left_at = now() where id = $1`, [
      ids(t.lina),
    ]);
    const gone = await call(t.rami, 'PUT', t.sharesUrl, {
      shares: [
        { participantId: ids(t.rami), weight: 1 },
        { participantId: ids(t.lina), weight: 1 },
      ],
    });
    expect(gone.statusCode, gone.body).toBe(409);
    expect(await version(t.sessionId)).toBe(before);
    expect(await storedShares(t.itemId)).toEqual([]);
  });

  it('changes a split only while the line is a draft and the table is open', async () => {
    const t = await table('draft');
    const split = {
      shares: [
        { participantId: ids(t.rami), weight: 1 },
        { participantId: ids(t.nour), weight: 1 },
      ],
    };
    // A retry with the same key answers the same, once.
    const retryKey = uuidv7();
    const first = await call(t.rami, 'PUT', t.sharesUrl, split, retryKey);
    const retry = await call(t.rami, 'PUT', t.sharesUrl, split, retryKey);
    expect(first.statusCode, first.body).toBe(200);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json<SessionItemResult>().session.version).toBe(
      first.json<SessionItemResult>().session.version,
    );

    await query(`update session_items set status = 'pending_approval' where id = $1`, [t.itemId]);
    const sent = await call(t.rami, 'PUT', t.sharesUrl, { shares: [] });
    expect(sent.statusCode, sent.body).toBe(409);
    expect(sent.json<{ code: string }>().code).toBe('ITEM_NOT_DRAFT');

    await query(`update session_items set status = 'draft' where id = $1`, [t.itemId]);
    await query(`update table_sessions set status = 'bill_requested' where id = $1`, [t.sessionId]);
    const billed = await call(t.rami, 'PUT', t.sharesUrl, { shares: [] });
    expect(billed.statusCode, billed.body).toBe(409);
    expect(billed.json<{ code: string }>().code).toBe('SESSION_NOT_OPEN');
    expect(await storedShares(t.itemId)).toHaveLength(2);

    await query(`update table_sessions set status = 'open' where id = $1`, [t.sessionId]);
    const missing = await call(
      t.rami,
      'PUT',
      `/v1/public/sessions/${t.sessionId}/items/${uuidv7()}/shares`,
      { shares: [] },
    );
    expect(missing.statusCode, missing.body).toBe(404);
  });
});
