import { type AddressInfo } from 'node:net';

import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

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
  type MemberRole,
  realtimeRooms,
  type RealtimeEnvelope,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { signDinerDevice } from '../src/public/diner-device-cookie';
import { SessionPresence } from '../src/realtime/presence';
import { RealtimeGateway } from '../src/realtime/realtime-gateway';
import { signParticipantToken } from '../src/sessions/participant-token';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const DINER = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
/** Session events reach the table within a second (P4-T03.a acceptance). */
const LIVE_WITHIN_MS = 1_000;

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `chan-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

interface Phone {
  deviceId: string;
  cookie: string;
  ip: string;
  token?: string;
}

describe.skipIf(!runtime.ready)('the live session channel (P4-T03.a, ADR-060)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  let url: string;
  let deviceSecret: string;
  const mailer = new MemoryMailer();
  const sockets: Socket[] = [];

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });
  const base = (rid: string) => `/v1/restaurants/${rid}`;
  const browser = () => new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
  const cookieHeader = (client: TestBrowser, without: (name: string) => boolean = () => false) =>
    [...client.jar]
      .filter(([name]) => !without(name))
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');

  async function signUp(label: string) {
    const client = browser();
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const [row] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
    if (!row) throw new Error('no user row');
    return { client, email, userId: row.id };
  }

  /** A published restaurant with two tables, its organisation, and its owner. */
  async function liveRestaurant(label: string) {
    const owner = await signUp(label);
    const created = await owner.client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    const org = created.json<{ id: string }>().id;
    const res = await owner.client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    const category = await owner.client.post(
      `${base(rid)}/categories`,
      { name: { en: 'Mezze' } },
      key(),
    );
    await owner.client.post(
      `${base(rid)}/items`,
      {
        categoryId: category.json<{ id: string }>().id,
        name: { en: 'Hummus' },
        basePriceMinor: 650,
      },
      key(),
    );
    const published = await owner.client.post(`${base(rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    const table = async (name: string) => {
      const made = await owner.client.post(`${base(rid)}/tables`, { label: name }, key());
      expect(made.statusCode, made.body).toBe(201);
      return made.json<DiningTableView>();
    };
    return { owner, org, rid, t5: await table('5'), t9: await table('9') };
  }
  type Restaurant = Awaited<ReturnType<typeof liveRestaurant>>;

  /** A member with `role`, signed in with that organisation active. */
  async function member(r: Restaurant, role: MemberRole) {
    const account = await signUp(`${r.rid.slice(0, 4)}-${role}`);
    const memberId = uuidv7();
    await query('insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)', [
      memberId,
      account.userId,
      r.org,
      role,
    ]);
    const active = await account.client.post('/v1/auth/organization/set-active', {
      organizationId: r.org,
    });
    expect(active.statusCode).toBe(200);
    return { ...account, memberId };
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

  async function join(who: Phone, qrToken: string, displayName = 'Rami') {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/public/tables/${qrToken}/join`,
      headers: { origin: DINER, cookie: who.cookie, 'content-type': 'application/json' },
      payload: { displayName, locale: 'en' },
      remoteAddress: who.ip,
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const result = res.json<JoinTableResult>();
    who.token = result.token;
    return result;
  }

  function socketFor(
    namespace: '/diner' | '/staff',
    auth: unknown,
    headers: Record<string, string>,
  ): Socket {
    const socket = io(`${url}${namespace}`, {
      auth: auth as Record<string, unknown>,
      extraHeaders: headers,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      autoConnect: false,
    });
    sockets.push(socket);
    return socket;
  }

  const participantSocket = (who: Phone, token = who.token, origin = DINER) =>
    socketFor('/diner', { token }, { origin, cookie: who.cookie });

  const staffSocket = (cookie: string, restaurantId: string, origin = CONSOLE) =>
    socketFor('/staff', { restaurantId }, { origin, cookie });

  function connect(socket: Socket): Promise<{ connected: true } | { refused: string }> {
    return new Promise((resolve) => {
      socket.once('connect', () => {
        resolve({ connected: true });
      });
      socket.once('connect_error', (error: Error & { data?: { code?: string } }) => {
        resolve({ refused: error.data?.code ?? error.message });
      });
      socket.connect();
    });
  }

  function received(socket: Socket): RealtimeEnvelope[] {
    const list: RealtimeEnvelope[] = [];
    socket.onAny((_type: string, envelope: RealtimeEnvelope) => {
      list.push(envelope);
    });
    return list;
  }

  async function until<T>(read: () => T | undefined, ms = LIVE_WITHIN_MS): Promise<T> {
    const start = Date.now();
    for (;;) {
      const value = read();
      if (value !== undefined) return value;
      if (Date.now() - start > ms) throw new Error(`nothing within ${String(ms)} ms`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** The rooms a socket joined on the server, without its own. */
  function rooms(namespace: '/diner' | '/staff', socket: Socket): string[] | undefined {
    const gateway = app.get(RealtimeGateway);
    const server = (namespace === '/diner' ? gateway.diner : gateway.staff)?.sockets.get(
      socket.id ?? '',
    );
    return server ? [...server.rooms].filter((room) => room !== socket.id).sort() : undefined;
  }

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
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${String(address.port)}`;
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  afterAll(async () => {
    await app.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  describe('a phone at the table', () => {
    it('joins its own session room and hears the table, within a second', async () => {
      const r = await liveRestaurant('chan-hear');
      const rami = await phone();
      const sid = (await join(rami, r.t5.qrToken)).session.id;
      const socket = participantSocket(rami);
      expect(await connect(socket)).toEqual({ connected: true });
      expect(rooms('/diner', socket)).toEqual(
        [realtimeRooms.restaurantPublic(r.rid), realtimeRooms.session(sid)].sort(),
      );
      const heard = received(socket);

      // Another phone at another table: its session's events never reach Rami.
      const elsewhere = await phone();
      const otherSid = (await join(elsewhere, r.t9.qrToken, 'Nour')).session.id;
      const other = participantSocket(elsewhere);
      expect(await connect(other)).toEqual({ connected: true });
      const otherHeard = received(other);

      const started = Date.now();
      const maya = await phone();
      await join(maya, r.t5.qrToken, 'Maya');
      const joined = await until(() => heard.find((e) => e.type === 'participant.joined'));
      expect(Date.now() - started).toBeLessThan(LIVE_WITHIN_MS);
      expect(joined.aggregate).toEqual({ type: 'table_session', id: sid });

      await sleep(300);
      expect(otherHeard.filter((e) => e.aggregate.id !== otherSid)).toEqual([]);
    });

    it('refuses a token from another phone, a forged one, and a stranger’s site', async () => {
      const r = await liveRestaurant('chan-refuse');
      const rami = await phone();
      const joined = await join(rami, r.t5.qrToken);
      const thief = await phone();
      expect(await connect(participantSocket(thief, rami.token))).toEqual({
        refused: 'PARTICIPANT_TOKEN_REQUIRED',
      });
      const forged = signParticipantToken(
        {
          sid: joined.session.id,
          pid: joined.participant.id,
          rid: r.rid,
          oid: r.org,
          dev: rami.deviceId,
        },
        'z'.repeat(32),
      );
      expect(await connect(participantSocket(rami, forged))).toEqual({
        refused: 'PARTICIPANT_TOKEN_REQUIRED',
      });
      expect(await connect(participantSocket(rami, rami.token, CONSOLE))).toEqual({
        refused: 'ORIGIN_NOT_ALLOWED',
      });
      expect(
        await connect(
          socketFor(
            '/diner',
            { token: rami.token, restaurantId: r.rid },
            {
              origin: DINER,
              cookie: rami.cookie,
            },
          ),
        ),
      ).toEqual({ refused: 'HANDSHAKE_INVALID' });
    });

    it('keeps out whoever is still waiting, was removed, or sat at a closed table', async () => {
      const r = await liveRestaurant('chan-standing');
      const host = await phone();
      const sid = (await join(host, r.t5.qrToken, 'Host')).session.id;
      const locked = await app.inject({
        method: 'POST',
        url: `/v1/public/sessions/${sid}/lock`,
        headers: { origin: DINER, cookie: `${host.cookie}; rm_pt=${host.token ?? ''}`, ...key() },
        remoteAddress: host.ip,
      });
      expect(locked.statusCode, locked.body).toBe(200);

      const maya = await phone();
      const waiting = await join(maya, r.t5.qrToken, 'Maya');
      expect(waiting.participant.status).toBe('pending_approval');
      expect(await connect(participantSocket(maya))).toEqual({ refused: 'PARTICIPANT_PENDING' });

      // A tabled guest who was removed (P4-T12 makes the route; the row is what counts).
      const guest = await phone();
      await query(`update table_sessions set is_locked = false where id = $1`, [sid]);
      const g = await join(guest, r.t5.qrToken, 'Guest');
      await query(`update session_participants set status = 'removed' where id = $1`, [
        g.participant.id,
      ]);
      expect(await connect(participantSocket(guest))).toEqual({
        refused: 'PARTICIPANT_NOT_ACTIVE',
      });

      await query(`update table_sessions set status = 'closed', closed_at = now() where id = $1`, [
        sid,
      ]);
      expect(await connect(participantSocket(host))).toEqual({ refused: 'SESSION_CLOSED' });
    });

    it('counts a phone as present once it connects and pings', async () => {
      const r = await liveRestaurant('chan-presence');
      const rami = await phone();
      const joined = await join(rami, r.t5.qrToken);
      const presence = app.get(SessionPresence);
      expect(await presence.online(joined.session.id)).toEqual([]);
      const socket = participantSocket(rami);
      expect(await connect(socket)).toEqual({ connected: true });
      socket.emit('presence.ping');
      let online: string[] = [];
      for (let tries = 0; tries < 50 && online.length === 0; tries += 1) {
        await sleep(20);
        online = await presence.online(joined.session.id);
      }
      expect(online).toEqual([joined.participant.id]);
      // Nobody pinged within the last minute: not online.
      expect(await presence.online(joined.session.id, Date.now() + 61_000)).toEqual([]);
    });

    it('can be dropped from the table at once', async () => {
      const r = await liveRestaurant('chan-evict');
      const rami = await phone();
      const joined = await join(rami, r.t5.qrToken);
      const socket = participantSocket(rami);
      expect(await connect(socket)).toEqual({ connected: true });
      const gone = new Promise<string>((resolve) => {
        socket.once('disconnect', resolve);
      });
      await app.get(RealtimeGateway).evictParticipant(joined.session.id, joined.participant.id);
      expect(await gone).toBe('io server disconnect');
    });
  });

  describe('the staff connection', () => {
    it('gives the floor its rooms and tells it when a table opens', async () => {
      const r = await liveRestaurant('chan-staff');
      const socket = staffSocket(cookieHeader(r.owner.client), r.rid);
      expect(await connect(socket)).toEqual({ connected: true });
      expect(rooms('/staff', socket)).toEqual(
        [realtimeRooms.restaurantKitchen(r.rid), realtimeRooms.restaurantStaff(r.rid)].sort(),
      );
      const heard = received(socket);
      const rami = await phone();
      const sid = (await join(rami, r.t5.qrToken)).session.id;
      const opened = await until(() => heard.find((e) => e.type === 'session.opened'));
      expect(opened.aggregate.id).toBe(sid);
    });

    it('gives the kitchen only the kitchen room', async () => {
      const r = await liveRestaurant('chan-kitchen');
      const cook = await member(r, 'kitchen');
      const socket = staffSocket(cookieHeader(cook.client), r.rid);
      expect(await connect(socket)).toEqual({ connected: true });
      expect(rooms('/staff', socket)).toEqual([realtimeRooms.restaurantKitchen(r.rid)]);
      const heard = received(socket);
      const rami = await phone();
      await join(rami, r.t5.qrToken);
      await sleep(400);
      expect(heard).toEqual([]);
    });

    it('refuses strangers, other restaurants, diners and the signed-out', async () => {
      const r = await liveRestaurant('chan-staff-refuse');
      const other = await liveRestaurant('chan-staff-other');
      const ownerCookie = cookieHeader(r.owner.client);
      expect(await connect(staffSocket(ownerCookie, other.rid))).toEqual({
        refused: 'RESTAURANT_NOT_FOUND',
      });
      expect(await connect(staffSocket(ownerCookie, r.rid, DINER))).toEqual({
        refused: 'ORIGIN_NOT_ALLOWED',
      });
      expect(await connect(staffSocket('', r.rid))).toEqual({ refused: 'UNAUTHENTICATED' });
      expect(
        await connect(socketFor('/staff', { restaurantId: 'tayta' }, { origin: CONSOLE })),
      ).toEqual({ refused: 'HANDSHAKE_INVALID' });
      // A diner's participant token is no key to the staff rooms.
      const rami = await phone();
      await join(rami, r.t5.qrToken);
      expect(await connect(staffSocket(rami.cookie, r.rid))).toEqual({
        refused: 'UNAUTHENTICATED',
      });
    });

    it('lets a shared tablet in with its own device cookie, and not without it', async () => {
      const r = await liveRestaurant('chan-tablet');
      const waiter = await member(r, 'staff');
      const pin = await r.owner.client.put(
        `/v1/members/${waiter.memberId}/pin`,
        { pin: '2580' },
        key(),
      );
      expect(pin.statusCode, pin.body).toBe(204);
      const tablet = browser();
      const signIn = await tablet.post('/v1/auth/sign-in/email', {
        email: r.owner.email,
        password: PASSWORD,
      });
      expect(signIn.statusCode).toBe(200);
      const device = await tablet.post(
        `${base(r.rid)}/staff-devices`,
        { name: 'Pass tablet' },
        key(),
      );
      expect(device.statusCode, device.body).toBe(201);
      const switched = await tablet.post(
        `/v1/staff-devices/${device.json<{ id: string }>().id}/switch`,
        { memberId: waiter.memberId, pin: '2580' },
      );
      expect(switched.statusCode, switched.body).toBe(200);

      const withDevice = staffSocket(cookieHeader(tablet), r.rid);
      expect(await connect(withDevice)).toEqual({ connected: true });
      expect(rooms('/staff', withDevice)).toEqual(
        [realtimeRooms.restaurantKitchen(r.rid), realtimeRooms.restaurantStaff(r.rid)].sort(),
      );
      const withoutDevice = staffSocket(
        cookieHeader(tablet, (name) => name.endsWith('radd_device')),
        r.rid,
      );
      expect(await connect(withoutDevice)).toEqual({ refused: 'UNAUTHENTICATED' });
    });
  });
});
