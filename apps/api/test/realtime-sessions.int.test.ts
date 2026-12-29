import { type AddressInfo } from 'node:net';

import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  createDinerSocket,
  createStaffSocket,
  type LiveStatus,
  openSessionChannel,
  openStaffChannel,
} from '@radd/api-client';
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
  type MemberRole,
  realtimeRooms,
  type RealtimeEnvelope,
  type SessionState,
  sessionStateEnded,
  sessionStateSchema,
  SessionStore,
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

  /** A published restaurant with two tables and ordering on, its organisation, and its owner. */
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
    // A new restaurant starts with ordering off (ADR-066): the owner turns it on.
    const ordering = await owner.client.patch(
      base(rid),
      { orderingMode: 'diner_with_approval', groupOrderingEnabled: true },
      key(),
    );
    expect(ordering.statusCode, ordering.body).toBe(200);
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
      const mine = await join(rami, r.t5.qrToken);
      const sid = mine.session.id;
      const socket = participantSocket(rami);
      expect(await connect(socket)).toEqual({ connected: true });
      // Its own person's room too: where its lines go at a table of phones on their own (ADR-067).
      expect(rooms('/diner', socket)).toEqual(
        [
          realtimeRooms.restaurantPublic(r.rid),
          realtimeRooms.session(sid),
          realtimeRooms.participant(mine.participant.id),
        ].sort(),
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
        [
          realtimeRooms.restaurantKitchen(r.rid),
          realtimeRooms.restaurantStaff(r.rid),
          // The owner also hears how the organisation's menu imports go (P6-T02.b).
          realtimeRooms.organizationImports(r.org),
        ].sort(),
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

  describe('the clients catch up (P4-T03.b, ADR-060)', () => {
    const closers: (() => void)[] = [];
    afterEach(() => {
      for (const close of closers.splice(0)) close();
    });

    const me = async (who: Phone, sid: string) => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/public/sessions/${sid}/participants/me`,
        headers: { origin: DINER, cookie: `${who.cookie}; rm_pt=${who.token ?? ''}` },
        remoteAddress: who.ip,
      });
      return res;
    };

    const asPhone = (who: Phone, method: 'POST' | 'PATCH', path: string, payload?: object) =>
      app.inject({
        method,
        url: path,
        headers: {
          origin: DINER,
          cookie: `${who.cookie}; rm_pt=${who.token ?? ''}`,
          ...key(),
          ...(payload ? { 'content-type': 'application/json' } : {}),
        },
        ...(payload ? { payload } : {}),
        remoteAddress: who.ip,
      });

    const stateOf = (who: Phone, sid: string) =>
      app.inject({
        method: 'GET',
        url: `/v1/public/sessions/${sid}/state`,
        headers: { origin: DINER, cookie: `${who.cookie}; rm_pt=${who.token ?? ''}` },
        remoteAddress: who.ip,
      });

    /** A fresh read of the table, as `who` sees it. */
    async function truthFor(who: Phone, sid: string): Promise<SessionState> {
      const res = await stateOf(who, sid);
      expect(res.statusCode, res.body).toBe(200);
      return sessionStateSchema.parse(res.json());
    }

    /** What a phone shows of its table. */
    interface Shown {
      version: number;
      isLocked: boolean;
      myName: string;
    }

    /**
     * A phone as the diner's `useTableSession` runs it (P4-T04): a real Socket.IO client with a
     * short reconnection delay, through `openSessionChannel`, into a `SessionStore` filled by
     * `GET …/state` and by events.
     */
    function phoneChannel(who: Phone, joined: JoinTableResult) {
      const sid = joined.session.id;
      const store = new SessionStore();
      const statuses: LiveStatus[] = [];
      let rereads = 0;
      const socket = createDinerSocket(url, {
        auth: { token: who.token },
        extraHeaders: { origin: DINER, cookie: who.cookie },
        transports: ['websocket'],
        reconnectionDelay: 200,
        reconnectionDelayMax: 400,
        forceNew: true,
      });
      const channel = openSessionChannel(socket, {
        sessionId: sid,
        version: joined.session.version,
        reread: async () => {
          rereads += 1;
          const res = await stateOf(who, sid);
          if ([401, 403, 410].includes(res.statusCode)) {
            store.end();
            return null;
          }
          if (res.statusCode !== 200) throw new Error(`re-read answered ${String(res.statusCode)}`);
          const read = sessionStateSchema.parse(res.json());
          store.replace(read);
          if (sessionStateEnded(read)) {
            store.end();
            return null;
          }
          return read.session.version;
        },
        onEvent: (type, envelope) => {
          if (store.receive(type, envelope) === 'reread') void channel.feed.resync();
        },
        onStatus: (status) => statuses.push(status),
      });
      closers.push(() => {
        channel.close();
      });
      const shown = (): Shown | undefined => {
        const state = store.getSnapshot().state;
        const mine = state?.participants.find((p) => p.id === joined.participant.id);
        return state && mine
          ? {
              version: state.session.version,
              isLocked: state.session.isLocked,
              myName: mine.displayName,
            }
          : undefined;
      };
      return { socket, channel, store, shown, statuses, rereads: () => rereads };
    }

    const last = (statuses: LiveStatus[]) => statuses.at(-1)?.state;

    it('re-reads on reconnecting after a lost connection, and shows what changed meanwhile', async () => {
      const r = await liveRestaurant('catch-up');
      const rami = await phone();
      const joined = await join(rami, r.t5.qrToken);
      const sid = joined.session.id;
      const live = phoneChannel(rami, joined);
      await until(() => (last(live.statuses) === 'live' ? true : undefined), 5_000);
      expect(live.rereads()).toBe(1);

      // The connection is lost (as when a phone changes networks); meanwhile the table changes.
      live.socket.io.engine.close();
      await until(() => (last(live.statuses) === 'reconnecting' ? true : undefined), 5_000);
      expect((await asPhone(rami, 'POST', `/v1/public/sessions/${sid}/lock`)).statusCode).toBe(200);
      const renamed = await asPhone(rami, 'PATCH', `/v1/public/sessions/${sid}/participants/me`, {
        displayName: 'Rami K.',
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
      const maya = await phone();
      expect((await join(maya, r.t5.qrToken, 'Maya')).participant.status).toBe('pending_approval');

      await until(
        () => (live.rereads() >= 2 && last(live.statuses) === 'live' ? true : undefined),
        5_000,
      );
      const truth = (await me(rami, sid)).json<MyParticipant>();
      expect(live.shown()).toEqual({
        version: truth.session.version,
        isLocked: true,
        myName: 'Rami K.',
      });
      expect(live.channel.feed.version).toBe(truth.session.version);

      // Live again: the next change arrives as an event, one version on, with no re-read.
      const before = live.rereads();
      expect((await asPhone(rami, 'POST', `/v1/public/sessions/${sid}/unlock`)).statusCode).toBe(
        200,
      );
      await until(() => (live.shown()?.isLocked ? undefined : true));
      expect(live.shown()?.version).toBe(truth.session.version + 1);
      expect(live.rereads()).toBe(before);
    });

    it('re-reads and connects again after the server dropped it, but not once removed', async () => {
      const r = await liveRestaurant('catch-up-drop');
      const rami = await phone();
      const joined = await join(rami, r.t5.qrToken);
      const sid = joined.session.id;
      const live = phoneChannel(rami, joined);
      await until(() => (last(live.statuses) === 'live' ? true : undefined), 5_000);

      await app.get(RealtimeGateway).evictParticipant(sid, joined.participant.id);
      await until(
        () => (live.rereads() >= 2 && last(live.statuses) === 'live' ? true : undefined),
        5_000,
      );
      expect(rooms('/diner', live.socket)).toContain(realtimeRooms.session(sid));

      await query(`update session_participants set status = 'removed' where id = $1`, [
        joined.participant.id,
      ]);
      await app.get(RealtimeGateway).evictParticipant(sid, joined.participant.id);
      await until(() => (last(live.statuses) === 'ended' ? true : undefined), 5_000);
      await sleep(600);
      expect(live.socket.connected).toBe(false);
      expect(live.channel.feed.active).toBe(false);
      expect(live.store.getSnapshot().ended).toBe(true);
    });

    it('gives the floor a fresh read after a lost connection', async () => {
      const r = await liveRestaurant('catch-up-floor');
      const openTables = async () =>
        (
          await query<{ id: string }>(
            `select id from table_sessions where restaurant_id = $1 and status = 'open' order by id`,
            [r.rid],
          )
        ).map((row) => row.id);
      // The floor's stand-in: the open sessions, read in full or added from `session.opened`.
      let shown: string[] = [];
      let resyncs = 0;
      const statuses: LiveStatus[] = [];
      const socket = createStaffSocket(url, {
        auth: { restaurantId: r.rid },
        extraHeaders: { origin: CONSOLE, cookie: cookieHeader(r.owner.client) },
        transports: ['websocket'],
        reconnectionDelay: 200,
        reconnectionDelayMax: 400,
        forceNew: true,
      });
      const channel = openStaffChannel(socket, {
        onEvent: (type, envelope) => {
          if (type === 'session.opened') shown = [...shown, envelope.aggregate.id].sort();
        },
        resync: async () => {
          resyncs += 1;
          shown = await openTables();
        },
        onStatus: (status) => statuses.push(status),
      });
      closers.push(() => {
        channel.close();
      });
      await until(() => (last(statuses) === 'live' ? true : undefined), 5_000);
      expect(resyncs).toBe(1);

      const rami = await phone();
      await join(rami, r.t5.qrToken);
      await until(() => (shown.length === 1 ? true : undefined));

      socket.io.engine.close();
      await until(() => (last(statuses) === 'reconnecting' ? true : undefined), 5_000);
      const nour = await phone();
      await join(nour, r.t9.qrToken, 'Nour');
      await until(() => (resyncs >= 2 && last(statuses) === 'live' ? true : undefined), 5_000);
      expect(shown).toEqual(await openTables());
      expect(shown).toHaveLength(2);
    });

    it('reads the whole table at one version (GET …/state, API §6)', async () => {
      const r = await liveRestaurant('state');
      const rami = await phone();
      const joined = await join(rami, r.t5.qrToken);
      const sid = joined.session.id;
      const nour = await phone();
      const nourJoined = await join(nour, r.t5.qrToken, 'Nour');
      expect(nourJoined.participant.status).toBe('active');
      // Rami's phone pinged; Nour's never connected.
      await app.get(SessionPresence).touch(sid, joined.participant.id);

      const read = await truthFor(rami, sid);
      expect(read.session).toMatchObject({
        id: sid,
        status: 'open',
        version: nourJoined.session.version,
        isLocked: false,
        hostParticipantId: joined.participant.id,
      });
      expect(read.me).toEqual({ participantId: joined.participant.id });
      expect(read.participants.map((p) => [p.displayName, p.role, p.status, p.online])).toEqual([
        ['Rami', 'host', 'active', true],
        ['Nour', 'guest', 'active', false],
      ]);
      expect(read).toMatchObject({ items: [], rounds: [], waiterCalls: [], billSummary: null });
      // Nour's phone reads the same table, as Nour.
      const asNour = await truthFor(nour, sid);
      expect(asNour.me).toEqual({ participantId: nourJoined.participant.id });
      expect({ ...asNour, me: read.me }).toEqual(read);

      // Someone waiting for the host's yes reads nothing; once let in, they read the table.
      expect((await asPhone(rami, 'POST', `/v1/public/sessions/${sid}/lock`)).statusCode).toBe(200);
      const maya = await phone();
      const mayaJoined = await join(maya, r.t5.qrToken, 'Maya');
      expect(mayaJoined.participant.status).toBe('pending_approval');
      expect((await stateOf(maya, sid)).statusCode).toBe(403);
      expect((await truthFor(rami, sid)).participants.map((p) => p.status)).toEqual([
        'active',
        'active',
        'pending_approval',
      ]);
      const approved = await asPhone(
        rami,
        'POST',
        `/v1/public/sessions/${sid}/participants/${mayaJoined.participant.id}/approve`,
      );
      expect(approved.statusCode, approved.body).toBe(200);
      expect((await truthFor(maya, sid)).participants).toHaveLength(3);

      // A token copied to another phone, or no token, reads nothing.
      const thief = await phone();
      expect((await stateOf({ ...thief, token: rami.token }, sid)).statusCode).toBe(401);
      expect((await stateOf({ ...rami, token: '' }, sid)).statusCode).toBe(401);

      // Someone removed is gone from everyone's read and reads nothing themselves.
      await query(`update session_participants set status = 'removed' where id = $1`, [
        nourJoined.participant.id,
      ]);
      expect((await stateOf(nour, sid)).statusCode).toBe(403);
      expect((await truthFor(rami, sid)).participants.map((p) => p.displayName)).toEqual([
        'Rami',
        'Maya',
      ]);

      // A closed table reads nothing.
      await query(`update table_sessions set status = 'closed', closed_at = now() where id = $1`, [
        sid,
      ]);
      expect((await stateOf(rami, sid)).statusCode).toBe(410);
    });

    it('keeps three phones on the same table through 50 random changes (fuzz)', async () => {
      const r = await liveRestaurant('fuzz');
      const people = [await phone(), await phone(), await phone()];
      const [host, ...guests] = people as [Phone, Phone, Phone];
      const hostJoined = await join(host, r.t5.qrToken, 'Host');
      const sid = hostJoined.session.id;
      const joins = [hostJoined];
      for (const [index, guest] of guests.entries()) {
        joins.push(await join(guest, r.t5.qrToken, `Guest ${String(index + 1)}`));
      }
      const lives = people.map((who, index) => phoneChannel(who, joins[index] as JoinTableResult));
      await until(
        () => (lives.every((live) => last(live.statuses) === 'live') ? true : undefined),
        5_000,
      );

      // A seeded generator, so a failure can be replayed from the seed in its message:
      // `FUZZ_SEED=<seed> pnpm --filter @radd/api exec vitest run --config vitest.int.config.mts …`.
      const seed = Number(process.env.FUZZ_SEED) || Date.now() % 2_147_483_647 || 1;
      let next = seed;
      const random = (n: number) => {
        next = (next * 48_271) % 2_147_483_647;
        return next % n;
      };
      const names = ['Rami', 'Maya', 'Nour', 'Karim', 'Lea', 'Tayta', 'Jad', 'Rita'];
      const emojis = ['🌶', '🍋', '🫒', '🧆', null];
      let locked = false;
      // Seats taken, waiting people included, as the API counts them against the table's limit
      // (MAX_SESSION_PARTICIPANTS): a scan past it must be refused, not let in.
      let seated = people.length;
      const latecomers: { who: Phone; id: string }[] = [];
      let made = 0;
      while (made < 50) {
        const who = people[random(3)] as Phone;
        const choice = random(6);
        let res;
        if (choice === 0) {
          res = await asPhone(who, 'PATCH', `/v1/public/sessions/${sid}/participants/me`, {
            displayName: `${names[random(names.length)] ?? 'Rami'} ${String(made)}`,
          });
        } else if (choice === 1) {
          res = await asPhone(who, 'PATCH', `/v1/public/sessions/${sid}/participants/me`, {
            emoji: emojis[random(emojis.length)] ?? null,
          });
        } else if (choice === 2) {
          res = await asPhone(who, 'PATCH', `/v1/public/sessions/${sid}/participants/me`, {
            isReady: random(2) === 0,
          });
        } else if (choice === 3) {
          res = await asPhone(
            host,
            'POST',
            `/v1/public/sessions/${sid}/${locked ? 'unlock' : 'lock'}`,
          );
          locked = !locked;
        } else if (choice === 4 && latecomers.length < 6) {
          // Someone else scans the table's code: in at once, waiting while it is locked, or
          // turned away once every seat is taken.
          const late = await phone();
          const scan = await app.inject({
            method: 'POST',
            url: `/v1/public/tables/${r.t5.qrToken}/join`,
            headers: { origin: DINER, cookie: late.cookie, 'content-type': 'application/json' },
            payload: { displayName: `Late ${String(made)}`, locale: 'en' },
            remoteAddress: late.ip,
          });
          if (seated >= MAX_SESSION_PARTICIPANTS) {
            expect(scan.statusCode, `seed ${String(seed)}: ${scan.body}`).toBe(409);
            expect(scan.json<{ code: string }>().code).toBe('SESSION_FULL');
            made += 1;
            continue;
          }
          expect(scan.statusCode, `seed ${String(seed)}: ${scan.body}`).toBe(locked ? 202 : 201);
          const result = scan.json<JoinTableResult>();
          expect(result.participant.status, `seed ${String(seed)}`).toBe(
            locked ? 'pending_approval' : 'active',
          );
          seated += 1;
          if (result.participant.status === 'pending_approval') {
            latecomers.push({ who: late, id: result.participant.id });
          }
          made += 1;
          continue;
        } else {
          const waiting = latecomers.pop();
          if (!waiting) continue;
          const decision = random(2) === 0 ? 'approve' : 'deny';
          res = await asPhone(
            host,
            'POST',
            `/v1/public/sessions/${sid}/participants/${waiting.id}/${decision}`,
          );
          // Someone turned away gives their seat back; someone let in keeps it.
          if (decision === 'deny') seated -= 1;
        }
        expect(res.statusCode, `seed ${String(seed)}: ${res.body}`).toBe(200);
        made += 1;
      }

      const truth = await truthFor(host, sid);
      const withoutPresence = (state: SessionState | null) =>
        state && {
          ...state,
          me: undefined,
          participants: state.participants.map(({ online: _online, ...rest }) => rest),
        };
      await until(
        () =>
          lives.every((live) => live.store.version === truth.session.version) ? true : undefined,
        5_000,
      );
      for (const live of lives) {
        expect(withoutPresence(live.store.getSnapshot().state), `seed ${String(seed)}`).toEqual(
          withoutPresence(truth),
        );
      }
      // Every change came as an event: one read per phone, on connecting.
      expect(lives.map((live) => live.rereads())).toEqual([1, 1, 1]);
    });
  });
});
