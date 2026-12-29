import { type IncomingHttpHeaders, type Server as HttpServer } from 'node:http';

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
import { type Namespace, Server, type Socket } from 'socket.io';

import { type DbHandle, findMemberRole, findRestaurantOrganization } from '@radd/db';
import { realtimeRooms, type RealtimeRefusal } from '@radd/shared';

import { type AuthSession } from '../auth/auth-session';
import { type Auth } from '../auth/auth.config';
import { AUTH } from '../auth/auth.module';
import { PinSessionGate } from '../auth/pin-session';
import { resolveAuthSession, sessionCookieName } from '../auth/resolve-session';
import { LiveAvailability } from '../availability/live-availability';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { DB } from '../db/db.module';
import { type ParticipantClaims } from '../sessions/participant-token';
import { SlidingWindowThrottlerStorage } from '../throttling/sliding-window.storage';
import { VALKEY } from '../valkey/valkey.module';
import { catchCommandErrors } from './catch-command-errors';
import { checkDinerHandshake, DINER_SOCKET_LIMIT } from './diner-handshake';
import { checkParticipantHandshake } from './participant-handshake';
import { readParticipantStanding } from './participant-standing';
import { PRESENCE_MIN_WRITE_GAP_MS, SessionPresence } from './presence';
import {
  checkStaffHandshake,
  STAFF_SOCKET_LIMIT,
  type StaffMembership,
  type StaffRoomKind,
  staffRoomsFor,
} from './staff-handshake';

/** Socket.IO's path on the API's own host (API §7). */
export const SOCKET_PATH = '/socket.io';

/** The refusal of every connection to the main namespace `/`. */
export const MAIN_NAMESPACE_REFUSAL = 'NAMESPACE_NOT_ALLOWED';

/** Node's longest timer; a token's expiry is never further away than 12 hours anyway. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** How often a connected socket's standing is read again: a backstop, not the eviction path. */
export const RECHECK_INTERVAL_MS = 5 * 60 * 1000;

/** What a `/diner` handshake proved, kept on the socket. */
export type DinerSocketData =
  | { kind: 'public'; deviceId: string; restaurantId: string }
  | {
      kind: 'participant';
      deviceId: string;
      restaurantId: string;
      claims: ParticipantClaims;
      /** The last presence write, to skip pings that change nothing. */
      lastPresenceAt: number;
    };

/** What a `/staff` handshake proved, kept on the socket. */
export interface StaffSocketData {
  userId: string;
  restaurantId: string;
  organizationId: string;
  rooms: StaffRoomKind[];
}

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

function hasTokenKey(auth: unknown): boolean {
  return typeof auth === 'object' && auth !== null && Object.hasOwn(auth, 'token');
}

/**
 * The realtime gateway (ADR-053, ADR-060): Socket.IO on the API's HTTP server with the Redis
 * adapter, so the events the outbox emits through `@socket.io/redis-emitter` (ADR-028: key
 * `socket.io`, MessagePack) reach the sockets connected to any API instance.
 *
 * - `/diner`, public shape `{ restaurantId }`: joins `restaurant:{rid}:public` (P3-T09).
 * - `/diner`, participant shape `{ token }`: joins its own `session:{sid}` and its restaurant's
 *   public room, and may send `presence.ping`. Nothing else: no listener lets a phone name a room.
 * - `/staff`, `{ restaurantId }` with the console's cookies: joins the restaurant's staff room
 *   and/or kitchen room, by role. It sends nothing to the server.
 *
 * A participant socket is dropped when its token expires; every socket's standing is read again
 * every five minutes and the socket dropped when it is gone (a backstop: leaving, removal and the
 * session's end drop the sockets at once from P4-T12 on, through `evictParticipant`).
 */
@Injectable()
export class RealtimeGateway implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RealtimeGateway.name);
  private io: Server | undefined;
  private readonly subscribers: Redis[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout[]>();
  private sessionCookie = '';

  constructor(
    private readonly http: HttpAdapterHost,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly pinSessions: PinSessionGate,
    private readonly availability: LiveAvailability,
    private readonly presence: SessionPresence,
  ) {}

  /** The namespaces, for tests. */
  get diner(): Namespace | undefined {
    return this.io?.of('/diner');
  }

  get staff(): Namespace | undefined {
    return this.io?.of('/staff');
  }

  async onApplicationBootstrap(): Promise<void> {
    this.sessionCookie = await sessionCookieName(this.auth);
    const server = this.http.httpAdapter.getHttpServer() as HttpServer;
    const dinerOrigin = new URL(this.env.DINER_PUBLIC_URL).origin;
    const consoleOrigin = new URL(this.env.CONSOLE_PUBLIC_URL).origin;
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
      // Browsers on the diner site and the console only; each handshake checks the Origin again
      // for its own namespace (polling and WebSocket alike), since CORS alone does not stop a
      // WebSocket.
      cors: { origin: [dinerOrigin, consoleOrigin], credentials: true },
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
    const allow = async (key: string, limit: { ttlMs: number; limit: number }) =>
      !(await limiter.increment(key, limit.ttlMs, limit.limit)).isBlocked;
    const allowDevice = (deviceId: string) => allow(`diner-socket:${deviceId}`, DINER_SOCKET_LIMIT);

    io.of('/diner').use((socket, next) => {
      const { headers, auth } = socket.handshake;
      const request = { origin: headers.origin, cookie: headers.cookie, auth };
      const decided: Promise<DinerSocketData | RealtimeRefusal> = hasTokenKey(auth)
        ? checkParticipantHandshake(request, {
            dinerOrigin,
            deviceCookieSecret: this.env.DEVICE_COOKIE_SECRET,
            participantTokenSecret: this.env.PARTICIPANT_TOKEN_SECRET,
            allowDevice,
            standing: (claims) => readParticipantStanding(this.handle, claims),
          }).then((result) =>
            result.ok
              ? {
                  kind: 'participant',
                  deviceId: result.claims.dev,
                  restaurantId: result.claims.rid,
                  claims: result.claims,
                  lastPresenceAt: 0,
                }
              : result.refusal,
          )
        : checkDinerHandshake(request, {
            dinerOrigin,
            deviceCookieSecret: this.env.DEVICE_COOKIE_SECRET,
            allowDevice,
            isLiveRestaurant: async (restaurantId) =>
              (await this.availability.read(restaurantId)) !== undefined,
          }).then((result) =>
            result.ok
              ? {
                  kind: 'public',
                  deviceId: result.deviceId,
                  restaurantId: result.handshake.restaurantId,
                }
              : result.refusal,
          );
      decided
        .then((outcome) => {
          if (typeof outcome === 'string') {
            next(refusal(outcome));
            return;
          }
          socket.data = outcome;
          next();
        })
        .catch((error: unknown) => {
          this.logger.error({ err: errorFields(error) }, 'diner handshake failed');
          next(refusal('UNAVAILABLE'));
        });
    });
    io.of('/diner').on('connection', (socket) => {
      const data = socket.data as DinerSocketData;
      void socket.join(realtimeRooms.restaurantPublic(data.restaurantId));
      if (data.kind === 'participant') this.onParticipant(socket, data);
    });

    io.of('/staff').use((socket, next) => {
      const { headers, auth } = socket.handshake;
      checkStaffHandshake(
        { origin: headers.origin, auth },
        {
          consoleOrigin,
          session: () => this.readSession(headers),
          allowUser: (userId) => allow(`staff-socket:${userId}`, STAFF_SOCKET_LIMIT),
          membership: (restaurantId, session) => this.readMembership(restaurantId, session),
        },
      )
        .then((result) => {
          if (!result.ok) {
            next(refusal(result.refusal));
            return;
          }
          const data: StaffSocketData = {
            userId: result.session.userId,
            restaurantId: result.restaurantId,
            organizationId: result.membership.organizationId,
            rooms: result.rooms,
          };
          socket.data = data;
          next();
        })
        .catch((error: unknown) => {
          this.logger.error({ err: errorFields(error) }, 'staff handshake failed');
          next(refusal('UNAVAILABLE'));
        });
    });
    io.of('/staff').on('connection', (socket) => {
      const data = socket.data as StaffSocketData;
      const roomOf: Record<StaffRoomKind, string> = {
        staff: realtimeRooms.restaurantStaff(data.restaurantId),
        kitchen: realtimeRooms.restaurantKitchen(data.restaurantId),
        imports: realtimeRooms.organizationImports(data.organizationId),
      };
      for (const kind of data.rooms) void socket.join(roomOf[kind]);
      this.watch(socket, () => this.staffStillAllowed(socket.handshake.headers, data));
    });
  }

  /**
   * Drops every socket of one participant, on every instance (P4-T12 calls it when someone
   * leaves, is removed, or the session ends). Resolves once the adapter has asked them all.
   */
  async evictParticipant(sessionId: string, participantId: string): Promise<void> {
    const sockets = await this.io?.of('/diner').in(realtimeRooms.session(sessionId)).fetchSockets();
    for (const socket of sockets ?? []) {
      const data = socket.data as DinerSocketData;
      if (data.kind === 'participant' && data.claims.pid === participantId) {
        socket.disconnect(true);
      }
    }
  }

  private onParticipant(socket: Socket, data: Extract<DinerSocketData, { kind: 'participant' }>) {
    const { claims } = data;
    void socket.join(realtimeRooms.session(claims.sid));
    // Their own lines and rounds at a table where each phone orders on its own (ADR-067).
    void socket.join(realtimeRooms.participant(claims.pid));
    const ping = () => {
      const now = Date.now();
      if (now - data.lastPresenceAt < PRESENCE_MIN_WRITE_GAP_MS) return;
      data.lastPresenceAt = now;
      void this.presence.touch(claims.sid, claims.pid, now);
    };
    ping();
    // The only thing a phone may send. Its arguments are ignored: the socket says who it is.
    socket.on('presence.ping', ping);
    // The token's own end: the phone must not keep hearing the table past it.
    const untilExpiry = Math.min(claims.exp * 1000 - Date.now(), MAX_TIMEOUT_MS);
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(untilExpiry, 0));
    this.watch(
      socket,
      async () => (await readParticipantStanding(this.handle, claims)) === 'active',
      [expiry],
    );
  }

  /**
   * Reads the socket's standing again every five minutes and drops it when it is gone. A read
   * that fails keeps the socket (the database may be back next time).
   */
  private watch(
    socket: Socket,
    stillAllowed: () => Promise<boolean>,
    extra: NodeJS.Timeout[] = [],
  ) {
    const interval = setInterval(() => {
      stillAllowed()
        .then((allowed) => {
          if (!allowed) socket.disconnect(true);
        })
        .catch((error: unknown) => {
          this.logger.warn({ err: errorFields(error) }, 'realtime re-check failed');
        });
    }, RECHECK_INTERVAL_MS);
    const timers = [interval, ...extra];
    for (const timer of timers) timer.unref();
    this.timers.set(socket.id, timers);
    socket.on('disconnect', () => {
      for (const timer of timers) clearTimeout(timer);
      this.timers.delete(socket.id);
    });
  }

  private async staffStillAllowed(
    headers: IncomingHttpHeaders,
    data: StaffSocketData,
  ): Promise<boolean> {
    const session = await this.readSession(headers);
    if (session?.userId !== data.userId) return false;
    const membership = await this.readMembership(data.restaurantId, session);
    if (membership?.organizationId !== data.organizationId) return false;
    // A role that changed may no longer hear every room the socket joined.
    const rooms = staffRoomsFor({
      kind: 'member',
      userId: session.userId,
      organizationId: membership.organizationId,
      role: membership.role,
      pinSession: session.pinSession,
    });
    return data.rooms.every((room) => rooms.includes(room));
  }

  private readSession(headers: IncomingHttpHeaders): Promise<AuthSession | undefined> {
    return resolveAuthSession(this.auth, this.pinSessions, headers, this.sessionCookie);
  }

  /**
   * The member's role in the restaurant's organisation, as `AuthzGuard` finds it on `:rid`
   * routes: a PIN session only in its own device's organisation.
   */
  private async readMembership(
    restaurantId: string,
    session: AuthSession,
  ): Promise<StaffMembership | undefined> {
    const organizationId = await findRestaurantOrganization(this.handle.db, restaurantId);
    if (!organizationId) return undefined;
    if (session.pinSession && organizationId !== session.activeOrganizationId) return undefined;
    const role = await findMemberRole(this.handle.db, organizationId, session.userId);
    return role === undefined ? undefined : { organizationId, role };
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
      // its sockets too.
      io.of('/diner').local.disconnectSockets(true);
      io.of('/staff').local.disconnectSockets(true);
      for (const namespace of [io.sockets, io.of('/diner'), io.of('/staff')]) {
        await Promise.resolve(namespace.adapter.close()).catch(() => undefined);
      }
      io.engine.close();
    }
    for (const timers of this.timers.values()) for (const timer of timers) clearTimeout(timer);
    this.timers.clear();
    await Promise.all(this.subscribers.map((client) => client.quit().catch(() => undefined)));
    this.subscribers.length = 0;
  }
}

/** A refusal as Socket.IO sends it: the message and `data.code` reach the phone. */
function refusal(code: RealtimeRefusal): Error & { data: { code: RealtimeRefusal } } {
  return Object.assign(new Error(code), { data: { code } });
}
