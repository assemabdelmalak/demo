import { type Server as HttpServer } from 'node:http';

import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { createAdapter } from '@socket.io/redis-adapter';
import { type Redis } from 'ioredis';
import { type Namespace, Server } from 'socket.io';

import { realtimeRooms, type RealtimeRefusal } from '@radd/shared';

import { LiveAvailability } from '../availability/live-availability';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';
import { catchCommandErrors } from './catch-command-errors';
import { checkDinerHandshake, DINER_SOCKET_LIMIT } from './diner-handshake';

/** Socket.IO's path on the API's own host (API §7). */
export const SOCKET_PATH = '/socket.io';

/** The refusal of every connection to the main namespace `/`. */
export const MAIN_NAMESPACE_REFUSAL = 'NAMESPACE_NOT_ALLOWED';

/** What the handshake proved, kept on the socket. */
export interface DinerSocketData {
  deviceId: string;
  restaurantId: string;
}

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

/**
 * The public part of the realtime gateway (ADR-053), built ahead of P4-T03: Socket.IO on the
 * API's HTTP server with the Redis adapter, so the events the outbox emits through
 * `@socket.io/redis-emitter` (ADR-028: key `socket.io`, MessagePack) reach the phones connected
 * to any API instance.
 *
 * Only `/diner` exists, and a socket there joins one room: `restaurant:{rid}:public`. It sends
 * nothing to the server (no listener is registered), so it cannot join anything else. Session
 * rooms, participant tokens and `/staff` with its Origin and membership checks are P4-T03.
 */
@Injectable()
export class RealtimeGateway implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RealtimeGateway.name);
  private io: Server | undefined;
  private readonly subscribers: Redis[] = [];

  constructor(
    private readonly http: HttpAdapterHost,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly availability: LiveAvailability,
  ) {}

  /** The namespace, for tests. */
  get diner(): Namespace | undefined {
    return this.io?.of('/diner');
  }

  onApplicationBootstrap(): void {
    const server = this.http.httpAdapter.getHttpServer() as HttpServer;
    const dinerOrigin = new URL(this.env.DINER_PUBLIC_URL).origin;
    // The adapter needs its own two connections: one subscribed (it can run nothing else), one
    // to publish. They keep the API connection's short timeouts and reconnect by themselves.
    const pub = this.valkey.duplicate({ connectionName: 'radd-api-io-pub' });
    const sub = this.valkey.duplicate({ connectionName: 'radd-api-io-sub' });
    this.subscribers.push(pub, sub);
    for (const client of [pub, sub]) {
      // Without a listener ioredis would report every reconnect attempt as an unhandled error.
      client.on('error', (error: unknown) => {
        this.logger.warn({ err: errorFields(error) }, 'realtime Valkey connection error');
      });
      // The adapter does not wait for its subscribes and publishes; see catchCommandErrors.
      catchCommandErrors(client, (command, error) => {
        if (this.io === undefined) return; // closing: the connection is meant to go away
        this.logger.warn({ command, err: errorFields(error) }, 'realtime Valkey command failed');
      });
    }

    const io = new Server(server, {
      path: SOCKET_PATH,
      serveClient: false,
      // Browsers on the diner site only; the handshake checks the Origin again (polling and
      // WebSocket alike), since CORS alone does not stop a WebSocket.
      cors: { origin: [dinerOrigin], credentials: true },
      // Notifications are small (8 KB cap, ADR-028); nothing larger is ever accepted.
      maxHttpBufferSize: 16_384,
      // A connection that joins no namespace (every handshake refused) is closed after this
      // rather than Socket.IO's 45 s: phones join `/diner` at once (security review of Phase 3).
      connectTimeout: 10_000,
      adapter: createAdapter(pub, sub),
    });
    this.io = io;

    // The main namespace always exists in Socket.IO and would take anyone, with no cookie, from
    // any site, and keep them connected (security review of Phase 3, L1). Nothing is sent there
    // and nothing may wait there.
    io.of('/').use((_socket, next) => {
      next(
        Object.assign(new Error(MAIN_NAMESPACE_REFUSAL), {
          data: { code: MAIN_NAMESPACE_REFUSAL },
        }),
      );
    });

    const limiter = new SlidingWindowThrottlerStorage(this.valkey, 'rl:');
    io.of('/diner').use((socket, next) => {
      const { headers, auth } = socket.handshake;
      checkDinerHandshake(
        { origin: headers.origin, cookie: headers.cookie, auth },
        {
          dinerOrigin,
          deviceCookieSecret: this.env.DEVICE_COOKIE_SECRET,
          allowDevice: async (deviceId) =>
            !(
              await limiter.increment(
                `diner-socket:${deviceId}`,
                DINER_SOCKET_LIMIT.ttlMs,
                DINER_SOCKET_LIMIT.limit,
              )
            ).isBlocked,
          isLiveRestaurant: async (restaurantId) =>
            (await this.availability.read(restaurantId)) !== undefined,
        },
      )
        .then((result) => {
          if (!result.ok) {
            next(refusal(result.refusal));
            return;
          }
          const data: DinerSocketData = {
            deviceId: result.deviceId,
            restaurantId: result.handshake.restaurantId,
          };
          socket.data = data;
          next();
        })
        .catch((error: unknown) => {
          this.logger.error({ err: errorFields(error) }, 'diner handshake failed');
          next(refusal('UNAVAILABLE'));
        });
    });
    io.of('/diner').on('connection', (socket) => {
      const { restaurantId } = socket.data as DinerSocketData;
      void socket.join(realtimeRooms.restaurantPublic(restaurantId));
    });
  }

  /**
   * Before the HTTP server closes: an open WebSocket would keep it waiting. `io.close()` is not
   * used because it also closes the HTTP server, which Nest closes itself.
   */
  async beforeApplicationShutdown(): Promise<void> {
    const io = this.io;
    this.io = undefined;
    if (io) {
      // This instance's sockets only: without `local` the adapter asks every instance to drop
      // its diners too.
      io.of('/diner').local.disconnectSockets(true);
      for (const namespace of [io.sockets, io.of('/diner')]) {
        await Promise.resolve(namespace.adapter.close()).catch(() => undefined);
      }
      io.engine.close();
    }
    await Promise.all(this.subscribers.map((client) => client.quit().catch(() => undefined)));
    this.subscribers.length = 0;
  }
}

/** A refusal as Socket.IO sends it: the message and `data.code` reach the phone. */
function refusal(code: RealtimeRefusal): Error & { data: { code: RealtimeRefusal } } {
  return Object.assign(new Error(code), { data: { code } });
}
