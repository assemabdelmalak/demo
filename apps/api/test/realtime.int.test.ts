import { type AddressInfo } from 'node:net';

import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';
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
import { realtimeRooms, type RealtimeEnvelope, uuidv7 } from '@radd/shared';
import { RedisEmitterPublisher } from '@radd/shared/realtime-publisher';

import { createApp } from '../src/app.factory';
import { signDinerDevice } from '../src/public/diner-device-cookie';
import { DINER_SOCKET_LIMIT } from '../src/realtime/diner-handshake';
import { RealtimeGateway, MAIN_NAMESPACE_REFUSAL } from '../src/realtime/realtime-gateway';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const DINER = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
/** The phone has two seconds in the demo (ADR-053); the test waits at most that long. */
const LIVE_WITHIN_MS = 2_000;

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `live-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

describe.skipIf(!runtime.ready)('the diners’ live connection (P3-T09, ADR-053)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let redis: Redis;
  let app: NestFastifyApplication;
  let url: string;
  let deviceSecret: string;
  const mailer = new MemoryMailer();
  const sockets: Socket[] = [];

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

  /** A restaurant with one dish; published unless `publish` is false. */
  async function restaurant(client: TestBrowser, publish = true) {
    const res = await client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    const rid = res.json<{ id: string }>().id;
    const category = await client.post(`${base(rid)}/categories`, { name: { en: 'Mezze' } }, key());
    expect(category.statusCode, category.body).toBe(201);
    const dish = await client.post(
      `${base(rid)}/items`,
      {
        categoryId: category.json<{ id: string }>().id,
        name: { en: 'Hummus' },
        basePriceMinor: 650,
      },
      key(),
    );
    expect(dish.statusCode, dish.body).toBe(201);
    if (publish) {
      const published = await client.post(`${base(rid)}/menu/publish`, {}, key());
      expect(published.statusCode, published.body).toBe(200);
    }
    return { rid, dishId: dish.json<{ id: string }>().id };
  }

  const deviceCookie = (deviceId = uuidv7()) => `rm_dev=${signDinerDevice(deviceId, deviceSecret)}`;

  /** A phone's socket, not yet connected. */
  function phone(
    auth: unknown,
    headers: Record<string, string> = { origin: DINER, cookie: deviceCookie() },
    transports: ('polling' | 'websocket')[] = ['websocket'],
  ): Socket {
    const socket = io(`${url}/diner`, {
      auth: auth as Record<string, unknown>,
      extraHeaders: headers,
      transports,
      reconnection: false,
      forceNew: true,
      autoConnect: false,
    });
    sockets.push(socket);
    return socket;
  }

  /** Connects, or resolves with the refusal's code. */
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

  /** Every event the socket receives from now on. */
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

  const publisher = () => new RedisEmitterPublisher(redis);
  let eventCounter = 0;
  const envelope = (type: string, aggregateId: string): RealtimeEnvelope => {
    eventCounter += 1;
    return {
      eventId: String(1_000_000 + eventCounter),
      type,
      aggregate: { type: 'restaurant', id: aggregateId },
      occurredAt: new Date().toISOString(),
      payload: { marker: eventCounter },
    };
  };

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
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${String(address.port)}`;
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('joins its restaurant’s public room and nothing else, and ignores what the phone sends', async () => {
    const o = await owner('rooms');
    const r = await restaurant(o);
    const socket = phone({ restaurantId: r.rid });
    expect(await connect(socket)).toEqual({ connected: true });

    const gateway = app.get(RealtimeGateway);
    const rooms = () => {
      const server = gateway.diner?.sockets.get(socket.id ?? '');
      return server ? [...server.rooms].filter((room) => room !== socket.id) : undefined;
    };
    expect(await until(rooms)).toEqual([realtimeRooms.restaurantPublic(r.rid)]);

    // The server listens to nothing, so a request to join another room changes nothing.
    socket.emit('join', realtimeRooms.session(uuidv7()));
    socket.emit('staff.subscribe', { restaurantId: r.rid, rooms: ['staff', 'kitchen'] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(rooms()).toEqual([realtimeRooms.restaurantPublic(r.rid)]);
  });

  it('delivers an 86, a new rate and a publish from the console within 2 s', async () => {
    const o = await owner('live');
    const r = await restaurant(o);
    const socket = phone({ restaurantId: r.rid });
    const events = received(socket);
    expect(await connect(socket)).toEqual({ connected: true });

    const started = Date.now();
    const off = await o.patch(
      `${base(r.rid)}/items/${r.dishId}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(off.statusCode, off.body).toBe(200);
    const eightySixed = await until(() =>
      events.find((event) => event.type === 'menu.availability_changed'),
    );
    expect(Date.now() - started).toBeLessThan(LIVE_WITHIN_MS);
    expect(eightySixed).toMatchObject({
      aggregate: { type: 'restaurant', id: r.rid },
      payload: { itemIds: [r.dishId], optionIds: [], available: false },
    });

    const rate = await o.put(`${base(r.rid)}/exchange-rate`, { lbpRate: 90_000 }, key());
    expect(rate.statusCode, rate.body).toBe(200);
    expect(
      await until(() => events.find((event) => event.type === 'restaurant.settings_changed')),
    ).toMatchObject({ payload: { restaurantId: r.rid, fields: ['lbpRate'], lbpRate: 90_000 } });

    // A publish needs a change: an 86 is not one (ADR-042).
    const renamed = await o.patch(
      `${base(r.rid)}/items/${r.dishId}`,
      { name: { en: 'Hummus beiruti' } },
      key(),
    );
    expect(renamed.statusCode, renamed.body).toBe(200);
    const published = await o.post(`${base(r.rid)}/menu/publish`, {}, key());
    expect(published.statusCode, published.body).toBe(200);
    expect(
      await until(() => events.find((event) => event.type === 'menu.published')),
    ).toMatchObject({ payload: { version: 2 } });
  });

  it('works over long polling too, for networks that block WebSocket', async () => {
    const o = await owner('polling');
    const r = await restaurant(o);
    const socket = phone({ restaurantId: r.rid }, { origin: DINER, cookie: deviceCookie() }, [
      'polling',
    ]);
    const events = received(socket);
    expect(await connect(socket)).toEqual({ connected: true });
    await publisher().publish({
      rooms: [realtimeRooms.restaurantPublic(r.rid)],
      envelope: envelope('menu.availability_changed', r.rid),
    });
    expect(await until(() => events[0])).toMatchObject({ aggregate: { id: r.rid } });
  });

  it('never delivers another restaurant’s room, a session room or a staff room', async () => {
    const o = await owner('isolation');
    const mine = await restaurant(o);
    const other = await restaurant(o);
    const socket = phone({ restaurantId: mine.rid });
    const events = received(socket);
    expect(await connect(socket)).toEqual({ connected: true });

    const sent = publisher();
    await sent.publish({
      rooms: [realtimeRooms.restaurantPublic(other.rid)],
      envelope: envelope('menu.availability_changed', other.rid),
    });
    await sent.publish({
      rooms: [realtimeRooms.session(uuidv7())],
      envelope: envelope('session.updated', mine.rid),
    });
    await sent.publish({
      rooms: [realtimeRooms.restaurantStaff(mine.rid), realtimeRooms.restaurantKitchen(mine.rid)],
      envelope: envelope('round.submitted', mine.rid),
    });
    // Sent last on the same connection, so once it arrives the others would have too.
    const last = envelope('menu.published', mine.rid);
    await sent.publish({ rooms: [realtimeRooms.restaurantPublic(mine.rid)], envelope: last });
    await until(() => events.find((event) => event.eventId === last.eventId));
    expect(events.map((event) => event.eventId)).toEqual([last.eventId]);
  });

  it('refuses a phone without a genuine device cookie, from another site, or with a bad handshake', async () => {
    const o = await owner('refused');
    const r = await restaurant(o);
    const forged = `rm_dev=${uuidv7()}.${'A'.repeat(43)}`;
    const cases: [string, unknown, Record<string, string>, string][] = [
      ['no cookie', { restaurantId: r.rid }, { origin: DINER }, 'DEVICE_REQUIRED'],
      [
        'forged cookie',
        { restaurantId: r.rid },
        { origin: DINER, cookie: forged },
        'DEVICE_REQUIRED',
      ],
      [
        'another site',
        { restaurantId: r.rid },
        { origin: 'https://evil.example', cookie: deviceCookie() },
        'ORIGIN_NOT_ALLOWED',
      ],
      [
        'the console',
        { restaurantId: r.rid },
        { origin: CONSOLE, cookie: deviceCookie() },
        'ORIGIN_NOT_ALLOWED',
      ],
      ['no restaurant', {}, { origin: DINER, cookie: deviceCookie() }, 'HANDSHAKE_INVALID'],
      [
        'not an ID',
        { restaurantId: 'beit-tayta' },
        { origin: DINER, cookie: deviceCookie() },
        'HANDSHAKE_INVALID',
      ],
      [
        'a participant token (P4)',
        { restaurantId: r.rid, token: 'x' },
        { origin: DINER, cookie: deviceCookie() },
        'HANDSHAKE_INVALID',
      ],
    ];
    for (const [name, auth, headers, code] of cases) {
      expect(await connect(phone(auth, headers)), name).toEqual({ refused: code });
    }
  });

  it('refuses every connection to the main namespace, with or without a cookie (security review of Phase 3, L1)', async () => {
    const main = (headers: Record<string, string>) => {
      const socket = io(url, {
        extraHeaders: headers,
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        autoConnect: false,
      });
      sockets.push(socket);
      return socket;
    };
    const attempts: Record<string, string>[] = [
      {},
      { origin: 'https://evil.example' },
      { origin: DINER, cookie: deviceCookie() },
    ];
    for (const headers of attempts) {
      expect(await connect(main(headers)), JSON.stringify(headers)).toEqual({
        refused: MAIN_NAMESPACE_REFUSAL,
      });
    }
  });

  it('refuses an unknown restaurant and one with nothing published', async () => {
    const o = await owner('unknown');
    const draft = await restaurant(o, false);
    expect(await connect(phone({ restaurantId: uuidv7() }))).toEqual({
      refused: 'RESTAURANT_NOT_FOUND',
    });
    expect(await connect(phone({ restaurantId: draft.rid }))).toEqual({
      refused: 'RESTAURANT_NOT_FOUND',
    });
  });

  it('limits connections per device, not per address', async () => {
    const o = await owner('limit');
    const r = await restaurant(o);
    const cookie = deviceCookie();
    for (let i = 0; i < DINER_SOCKET_LIMIT.limit; i += 1) {
      const socket = phone({ restaurantId: r.rid }, { origin: DINER, cookie });
      expect(await connect(socket)).toEqual({ connected: true });
      socket.disconnect();
    }
    expect(await connect(phone({ restaurantId: r.rid }, { origin: DINER, cookie }))).toEqual({
      refused: 'RATE_LIMITED',
    });
    // Another phone on the same Wi-Fi is not affected.
    expect(await connect(phone({ restaurantId: r.rid }))).toEqual({ connected: true });
  });
});
