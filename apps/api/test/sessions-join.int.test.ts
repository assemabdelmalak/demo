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
  MAX_SESSION_PARTICIPANTS,
  type MyParticipant,
  type PublicTable,
  type SessionParticipantResult,
  type SessionView,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { signDinerDevice } from '../src/public/diner-device-cookie';
import { QueueProducer } from '../src/queues/queue-producer';
import { signParticipantToken } from '../src/sessions/participant-token';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const DINER = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `join-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** One phone: its device cookie and, once it joined, its participant token. */
interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
}

describe.skipIf(!runtime.ready)('joining a table (P4-T02.a, ADR-059)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let redis: Redis;
  let app: NestFastifyApplication;
  let deviceSecret: string;
  let tokenSecret: string;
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

  /** The owner turns ordering on, as the console's ordering settings do (ADR-066). */
  async function orderingOn(client: TestBrowser, rid: string) {
    const res = await client.patch(
      base(rid),
      { orderingMode: 'diner_with_approval', groupOrderingEnabled: true },
      key(),
    );
    expect(res.statusCode, res.body).toBe(200);
  }

  /**
   * A published restaurant with two active tables, ordering on unless `ordering` is false (a
   * new restaurant starts with it off, ADR-066); returns its org too.
   */
  async function liveRestaurant(label: string, { ordering = true } = {}) {
    const client = await owner(label);
    const res = await client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    if (ordering) await orderingOn(client, rid);
    const category = await client.post(`${base(rid)}/categories`, { name: { en: 'Mezze' } }, key());
    await client.post(
      `${base(rid)}/items`,
      {
        categoryId: category.json<{ id: string }>().id,
        name: { en: 'Hummus' },
        basePriceMinor: 650,
      },
      key(),
    );
    const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const table = async (label: string) => {
      const made = await client.post(`${base(rid)}/tables`, { label }, key());
      expect(made.statusCode, made.body).toBe(201);
      return made.json<DiningTableView>();
    };
    const [{ org } = { org: '' }] = await query<{ org: string }>(
      'select organization_id as org from restaurants where id = $1',
      [rid],
    );
    return { client, rid, org, t5: await table('5'), t9: await table('9') };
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

  const tokenCookie = (res: { headers: Record<string, unknown> }) => {
    const header = res.headers['set-cookie'];
    const values = (Array.isArray(header) ? header : [header]) as unknown[];
    const value = values.find((v): v is string => typeof v === 'string' && v.startsWith('rm_pt='));
    if (!value) throw new Error('no rm_pt cookie set');
    return value;
  };

  /** Joins and remembers the token on the phone (as its browser would). */
  async function join(
    who: Phone & { token?: string },
    qrToken: string,
    body: Record<string, unknown> = { displayName: 'Rami', locale: 'en' },
  ) {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/public/tables/${qrToken}/join`,
      headers: { origin: DINER, cookie: who.cookie, 'content-type': 'application/json' },
      payload: body,
      remoteAddress: who.ip,
    });
    if (res.statusCode < 300) who.token = res.json<JoinTableResult>().token;
    return res;
  }

  const cookies = (who: Phone & { token?: string }) =>
    who.token ? `${who.cookie}; rm_pt=${who.token}` : who.cookie;

  const call = (
    who: Phone & { token?: string },
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: Record<string, unknown>,
    cookie = cookies(who),
  ) =>
    app.inject({
      method,
      url,
      headers: {
        origin: DINER,
        cookie,
        ...(method === 'GET' ? {} : key()),
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { payload } : {}),
      remoteAddress: who.ip,
    });

  const events = (sessionId: string) =>
    query<{ type: string; room: string[]; payload: Record<string, unknown> }>(
      'select type, room, payload from outbox_events where aggregate_id = $1 order by id',
      [sessionId],
    );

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
    tokenSecret = env.PARTICIPANT_TOKEN_SECRET;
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

  it('opens a session for the first phone, makes it host, and sets the rm_pt cookie', async () => {
    const { rid, t5 } = await liveRestaurant('first');
    const rami = await phone();
    const res = await join(rami, t5.qrToken, {
      displayName: '  Rami  ',
      locale: 'ar',
      emoji: '🌯',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json<JoinTableResult>();
    expect(body.participant).toMatchObject({
      displayName: 'Rami',
      role: 'host',
      status: 'active',
      emoji: '🌯',
      locale: 'ar',
      addedByStaff: false,
    });
    expect(body.session).toMatchObject({
      status: 'open',
      isLocked: false,
      hostParticipantId: body.participant.id,
      orderingMode: 'diner_with_approval',
    });
    expect(body.pendingUntil).toBeNull();
    expect(tokenCookie(res)).toMatch(
      /^rm_pt=v1\.[^;]+; Path=\/; Max-Age=43200; HttpOnly; SameSite=Lax$/,
    );

    // The table route now shows the session: colours and initials, no names.
    const table = await app.inject({ method: 'GET', url: `/v1/public/tables/${t5.qrToken}` });
    const summary = table.json<PublicTable>().session;
    expect(summary).toEqual({
      id: body.session.id,
      status: 'open',
      isLocked: false,
      participantCount: 1,
      participants: [{ color: body.participant.color, initial: 'R' }],
    });
    expect(table.body).not.toContain('Rami');

    // Staff hear the session open; the table and staff hear the person join. One version each.
    const sent = await events(body.session.id);
    expect(sent.map((event) => event.type)).toEqual(['session.opened', 'participant.joined']);
    expect(sent[0]?.room).toEqual([`restaurant:${rid}:staff`]);
    expect(sent[1]?.room).toEqual([`session:${body.session.id}`, `restaurant:${rid}:staff`]);
    expect(sent[1]?.payload).toMatchObject({ sessionVersion: body.session.version });
  });

  it('puts two phones scanning at once in one session (GROUP_ORDERING E1)', async () => {
    const { t5 } = await liveRestaurant('e1');
    const phones = await Promise.all(Array.from({ length: 6 }, () => phone()));
    const answers = await Promise.all(
      phones.map((p, i) => join(p, t5.qrToken, { displayName: `P${String(i)}`, locale: 'en' })),
    );
    expect(answers.map((res) => res.statusCode)).toEqual(Array(6).fill(201));
    const sessions = new Set(answers.map((res) => res.json<JoinTableResult>().session.id));
    expect(sessions.size).toBe(1);
    const hosts = answers.filter((res) => res.json<JoinTableResult>().participant.role === 'host');
    expect(hosts).toHaveLength(1);
    // Each one a different colour.
    const colours = answers.map((res) => res.json<JoinTableResult>().participant.color);
    expect(new Set(colours).size).toBe(6);
    const [{ live } = { live: 0 }] = await query<{ live: number }>(
      `select count(*)::int as live from table_sessions
        where table_id = $1 and status in ('open', 'bill_requested')`,
      [t5.id],
    );
    expect(live).toBe(1);
  });

  it('gives the same phone the same person, and a closed session a new one (E13)', async () => {
    const { t5 } = await liveRestaurant('rejoin');
    const rami = await phone();
    const first = (await join(rami, t5.qrToken)).json<JoinTableResult>();
    const again = await join(rami, t5.qrToken, { displayName: 'Someone else', locale: 'en' });
    expect(again.statusCode).toBe(200);
    expect(again.json<JoinTableResult>().participant).toMatchObject({
      id: first.participant.id,
      displayName: 'Rami',
    });

    await query(`update table_sessions set status = 'closed', closed_at = now() where id = $1`, [
      first.session.id,
    ]);
    // The old token now answers 410.
    const gone = await call(rami, 'GET', `/v1/public/sessions/${first.session.id}/participants/me`);
    expect(gone.statusCode).toBe(410);
    expect(gone.json()).toMatchObject({ code: 'SESSION_CLOSED' });

    const fresh = await join(rami, t5.qrToken);
    expect(fresh.statusCode).toBe(201);
    expect(fresh.json<JoinTableResult>().session.id).not.toBe(first.session.id);
  });

  it('makes a newcomer at a locked table wait, lets the host approve, and tells everyone', async () => {
    const { t5 } = await liveRestaurant('locked');
    const host = await phone();
    const hosted = (await join(host, t5.qrToken)).json<JoinTableResult>();
    const sid = hosted.session.id;
    const locked = await call(host, 'POST', `/v1/public/sessions/${sid}/lock`);
    expect(locked.statusCode, locked.body).toBe(200);
    expect(locked.json<SessionView>().isLocked).toBe(true);

    const maya = await phone();
    const waiting = await join(maya, t5.qrToken, { displayName: 'Maya', locale: 'en' });
    expect(waiting.statusCode).toBe(202);
    const pending = waiting.json<JoinTableResult>();
    expect(pending.participant.status).toBe('pending_approval');
    expect(Date.parse(pending.pendingUntil ?? '') - Date.parse(pending.participant.joinedAt)).toBe(
      120_000,
    );

    // The 120 s timeout is queued for this very request.
    const queue = app.get(QueueProducer).queue('sessions.join_timeout');
    await expect.poll(async () => (await queue.getDelayed()).length).toBeGreaterThan(0);
    const job = (await queue.getDelayed()).find(
      (j) => (j.data as { participantId: string }).participantId === pending.participant.id,
    );
    expect(job?.opts.delay).toBe(120_000);
    expect(job?.data).toMatchObject({ sessionId: sid, requestedAt: pending.participant.joinedAt });

    // A waiting phone may read where it stands but do nothing else.
    const me = await call(maya, 'GET', `/v1/public/sessions/${sid}/participants/me`);
    expect(me.statusCode, me.body).toBe(200);
    expect(me.json<MyParticipant>().participant.status).toBe('pending_approval');
    const patched = await call(maya, 'PATCH', `/v1/public/sessions/${sid}/participants/me`, {
      isReady: true,
    });
    expect(patched.statusCode).toBe(403);

    // Only the host decides.
    const guest = await phone();
    await call(host, 'POST', `/v1/public/sessions/${sid}/unlock`);
    expect((await join(guest, t5.qrToken)).statusCode).toBe(201);
    const notHost = await call(
      guest,
      'POST',
      `/v1/public/sessions/${sid}/participants/${pending.participant.id}/approve`,
    );
    expect(notHost.statusCode).toBe(403);
    expect(notHost.json()).toMatchObject({ code: 'HOST_ONLY' });

    const approved = await call(
      host,
      'POST',
      `/v1/public/sessions/${sid}/participants/${pending.participant.id}/approve`,
    );
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json<SessionParticipantResult>().participant.status).toBe('active');
    const twice = await call(
      host,
      'POST',
      `/v1/public/sessions/${sid}/participants/${pending.participant.id}/approve`,
    );
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toMatchObject({ code: 'NOT_PENDING' });

    const types = (await events(sid)).map((event) => event.type);
    expect(types).toEqual([
      'session.opened',
      'participant.joined',
      'session.updated',
      'participant.join_requested',
      'session.updated',
      'participant.joined',
      'participant.joined',
    ]);
    // Every change moved the version by one.
    const versions = (await events(sid))
      .slice(1)
      .map((event) => event.payload.sessionVersion as number);
    expect(versions).toEqual(versions.map((_, i) => (versions[0] ?? 0) + i));
  });

  it('lets the host turn a waiting person away, who must ask again', async () => {
    const { t5 } = await liveRestaurant('deny');
    const host = await phone();
    const sid = (await join(host, t5.qrToken)).json<JoinTableResult>().session.id;
    await call(host, 'POST', `/v1/public/sessions/${sid}/lock`);
    const sam = await phone();
    const pid = (await join(sam, t5.qrToken)).json<JoinTableResult>().participant.id;
    const denied = await call(host, 'POST', `/v1/public/sessions/${sid}/participants/${pid}/deny`);
    expect(denied.statusCode, denied.body).toBe(200);
    expect(denied.json<SessionParticipantResult>().participant.status).toBe('removed');
    const left = (await events(sid)).at(-1);
    expect(left).toMatchObject({ type: 'participant.left', payload: { reason: 'denied' } });

    // The phone learns it, and asking again (even once the table is unlocked) waits once more.
    const me = await call(sam, 'GET', `/v1/public/sessions/${sid}/participants/me`);
    expect(me.json<MyParticipant>().participant.status).toBe('removed');
    await call(host, 'POST', `/v1/public/sessions/${sid}/unlock`);
    const retry = await join(sam, t5.qrToken);
    expect(retry.statusCode).toBe(202);
    expect(retry.json<JoinTableResult>().participant.id).toBe(pid);
  });

  it('refuses a token from another phone, another session, or none at all', async () => {
    const { t5, t9 } = await liveRestaurant('tokens');
    const rami = await phone();
    const joined = (await join(rami, t5.qrToken)).json<JoinTableResult>();
    const sid = joined.session.id;
    const url = `/v1/public/sessions/${sid}/participants/me`;

    expect((await call(rami, 'GET', url)).statusCode).toBe(200);
    const none = await call(rami, 'GET', url, undefined, rami.cookie);
    expect(none.statusCode).toBe(401);
    expect(none.json()).toMatchObject({ code: 'PARTICIPANT_TOKEN_REQUIRED' });

    // The token copied to another phone, with that phone's own device cookie.
    const thief = await phone();
    const copied = await call(
      thief,
      'GET',
      url,
      undefined,
      `${thief.cookie}; rm_pt=${joined.token}`,
    );
    expect(copied.statusCode).toBe(401);

    // A forged token naming this session.
    const forged = signParticipantToken(
      { sid, pid: joined.participant.id, rid: uuidv7(), oid: uuidv7(), dev: rami.deviceId },
      'another-secret-another-secret-0000',
    );
    expect(
      (await call(rami, 'GET', url, undefined, `${rami.cookie}; rm_pt=${forged}`)).statusCode,
    ).toBe(401);

    // A genuine token for table 9 does not open table 5's session.
    const other = await phone();
    await join(other, t9.qrToken);
    const elsewhere = await call(other, 'GET', url);
    expect(elsewhere.statusCode).toBe(403);
    expect(elsewhere.json()).toMatchObject({ code: 'PARTICIPANT_NOT_ACTIVE' });

    // A well-signed token whose claims name another organisation finds nothing.
    const wrongOrg = signParticipantToken(
      {
        sid,
        pid: joined.participant.id,
        rid: joined.session.id,
        oid: uuidv7(),
        dev: rami.deviceId,
      },
      tokenSecret,
    );
    expect(
      (await call(rami, 'GET', url, undefined, `${rami.cookie}; rm_pt=${wrongOrg}`)).statusCode,
    ).toBe(403);
  });

  it('needs the device cookie to join, and limits joins to five a device a minute', async () => {
    const { t5 } = await liveRestaurant('limits');
    const anonymous = await app.inject({
      method: 'POST',
      url: `/v1/public/tables/${t5.qrToken}/join`,
      headers: { origin: DINER, 'content-type': 'application/json' },
      payload: { displayName: 'Rami', locale: 'en' },
    });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: 'DEVICE_REQUIRED' });

    const rami = await phone();
    const answers: number[] = [];
    for (let i = 0; i < 6; i += 1) answers.push((await join(rami, t5.qrToken)).statusCode);
    expect(answers).toEqual([201, 200, 200, 200, 200, 429]);
  });

  it('keeps a new restaurant to the menu until the owner turns ordering on (ADR-066)', async () => {
    const { client, rid, t5 } = await liveRestaurant('off', { ordering: false });
    const settings = await client.get(base(rid));
    expect(settings.json()).toMatchObject({
      orderingMode: 'browse_only',
      groupOrderingEnabled: false,
    });
    const table = await app.inject({ method: 'GET', url: `/v1/public/tables/${t5.qrToken}` });
    expect(table.json<PublicTable>()).toMatchObject({ orderingMode: 'browse_only', session: null });

    const rami = await phone();
    const refused = await join(rami, t5.qrToken);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    expect(
      await query('select id from table_sessions where restaurant_id = $1', [rid]),
    ).toHaveLength(0);

    // The owner turns it on: the next scan joins, with no new publish.
    await orderingOn(client, rid);
    const joined = await join(rami, t5.qrToken);
    expect(joined.statusCode, joined.body).toBe(201);
    expect(joined.json<JoinTableResult>().session.orderingMode).toBe('diner_with_approval');
  });

  it('refuses a browse-only restaurant, bad names and a full table', async () => {
    const { rid, t5, t9 } = await liveRestaurant('refusals');
    const rami = await phone();
    for (const displayName of ['', '   ', 'x'.repeat(25), '\u202Eevil']) {
      const res = await join(rami, t5.qrToken, { displayName, locale: 'en' });
      expect(res.statusCode, displayName).toBe(400);
    }

    await query(`update restaurants set ordering_mode = 'browse_only' where id = $1`, [rid]);
    const browse = await join(rami, t5.qrToken);
    expect(browse.statusCode).toBe(409);
    expect(browse.json()).toMatchObject({ code: 'ORDERING_DISABLED' });
    const table = await app.inject({ method: 'GET', url: `/v1/public/tables/${t5.qrToken}` });
    expect(table.json<PublicTable>().orderingMode).toBe('browse_only');
    await query(`update restaurants set ordering_mode = 'diner_with_approval' where id = $1`, [
      rid,
    ]);

    // Fill table 9 to the cap with people added straight to the database.
    const first = await phone();
    const sid = (await join(first, t9.qrToken)).json<JoinTableResult>().session.id;
    await query(
      `insert into diner_devices (id) select gen_random_uuid() from generate_series(2, $1)`,
      [MAX_SESSION_PARTICIPANTS],
    );
    await query(
      `insert into session_participants
         (id, organization_id, restaurant_id, session_id, device_id, display_name, color)
       select gen_random_uuid(), s.organization_id, s.restaurant_id, s.id, d.id, 'Guest', '#E4572E'
         from table_sessions s,
              (select id from diner_devices
                where id not in (select device_id from session_participants where device_id is not null)
                order by first_seen_at desc limit $2) d
        where s.id = $1`,
      [sid, MAX_SESSION_PARTICIPANTS - 1],
    );
    const late = await phone();
    const full = await join(late, t9.qrToken);
    expect(full.statusCode).toBe(409);
    expect(full.json()).toMatchObject({ code: 'SESSION_FULL' });
  });

  it('lets a person rename themselves and get ready; the table hears it once', async () => {
    const { t5 } = await liveRestaurant('patch');
    const rami = await phone();
    const sid = (await join(rami, t5.qrToken)).json<JoinTableResult>().session.id;
    const url = `/v1/public/sessions/${sid}/participants/me`;
    const res = await call(rami, 'PATCH', url, { displayName: 'Rami K', isReady: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MyParticipant>().participant).toMatchObject({
      displayName: 'Rami K',
      isReady: true,
    });
    const same = await call(rami, 'PATCH', url, { displayName: 'Rami K' });
    expect(same.statusCode).toBe(200);
    expect((await events(sid)).filter((e) => e.type === 'participant.updated')).toHaveLength(1);
    expect((await call(rami, 'PATCH', url, {})).statusCode).toBe(400);

    // The audit log names the fields, never the name itself.
    const audits = await query<{ after: unknown }>(
      `select after from audit_logs where action = 'session_participant.update'`,
    );
    expect(JSON.stringify(audits)).not.toContain('Rami K');
  });

  it('writes a device’s last_seen_at at most once an hour', async () => {
    const rami = await phone();
    await query(
      `update diner_devices set last_seen_at = now() - interval '2 hours' where id = $1`,
      [rami.deviceId],
    );
    const seen = async () =>
      (
        await query<{ age: number }>(
          `select extract(epoch from now() - last_seen_at)::int as age from diner_devices where id = $1`,
          [rami.deviceId],
        )
      )[0]?.age ?? -1;
    await app.inject({
      method: 'POST',
      url: '/v1/public/devices',
      headers: { origin: DINER, cookie: rami.cookie },
      remoteAddress: rami.ip,
    });
    expect(await seen()).toBeLessThan(60);
    await query(
      `update diner_devices set last_seen_at = now() - interval '30 minutes' where id = $1`,
      [rami.deviceId],
    );
    await app.inject({
      method: 'POST',
      url: '/v1/public/devices',
      headers: { origin: DINER, cookie: rami.cookie },
      remoteAddress: rami.ip,
    });
    expect(await seen()).toBeGreaterThanOrEqual(29 * 60);
  });
});
