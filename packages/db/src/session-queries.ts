import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import {
  type Locale,
  type OrderingMode,
  type ParticipantRole,
  type ParticipantStatus,
  type ParticipantView,
  type SessionStatus,
  type SessionView,
  type SplitMode,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import { outboxEvents } from './schema/platform.js';
import { restaurants } from './schema/restaurants.js';
import { sessionParticipants, tableSessions } from './schema/sessions.js';
import { diningTables } from './schema/tables.js';

/**
 * Table sessions and the people in them (P4-T02.a, ADR-059; GROUP_ORDERING §2 to §4). Every
 * function runs in the caller's tenant transaction (`withTenant`), where Row Level Security keeps
 * it to one organisation. The API's join flow and the worker's join timeout share them, so a
 * change made by either bumps the session's version the same way.
 */

export interface SessionRow {
  id: string;
  restaurantId: string;
  tableId: string;
  status: SessionStatus;
  version: number;
  hostParticipantId: string | null;
  isLocked: boolean;
  orderingMode: OrderingMode;
  /** Off: each phone at the table orders on its own (P4-T08.c, ADR-067). */
  groupOrdering: boolean;
  openedAt: Date;
  /** When it ended; null while it is live. */
  closedAt: Date | null;
  /** Locked when the bill was first asked for (ADR-070); null while nobody has. */
  lbpRateSnapshot: number | null;
  /**
   * When the bill was asked for. Where each phone orders on its own, `status` stays `open` for the
   * others and this is when the first person still waiting for their bill asked.
   */
  billRequestedAt: Date | null;
  splitMode: SplitMode;
  /** For an equal split: also people who had nothing. */
  splitIncludeEveryone: boolean;
  /** For a custom split: what staff set, by participant ID. */
  customSplit: Record<string, number> | null;
}

export interface ParticipantRow {
  id: string;
  sessionId: string;
  restaurantId: string;
  deviceId: string | null;
  displayName: string;
  color: string;
  emoji: string | null;
  role: ParticipantRole;
  status: ParticipantStatus;
  isReady: boolean;
  locale: Locale;
  createdByStaffUserId: string | null;
  joinedAt: Date;
  leftAt: Date | null;
  /** Their own ask for the bill, where each phone orders on its own (ADR-070). */
  billRequestedAt: Date | null;
}

const sessionColumns = {
  id: tableSessions.id,
  restaurantId: tableSessions.restaurantId,
  tableId: tableSessions.tableId,
  status: tableSessions.status,
  version: tableSessions.version,
  hostParticipantId: tableSessions.hostParticipantId,
  isLocked: tableSessions.isLocked,
  orderingMode: tableSessions.orderingModeSnapshot,
  groupOrdering: tableSessions.groupOrderingSnapshot,
  openedAt: tableSessions.openedAt,
  closedAt: tableSessions.closedAt,
  lbpRateSnapshot: tableSessions.lbpRateSnapshot,
  billRequestedAt: tableSessions.billRequestedAt,
  splitMode: tableSessions.splitMode,
  splitIncludeEveryone: tableSessions.splitIncludeEveryone,
  customSplit: tableSessions.customSplit,
};

export const participantColumns = {
  id: sessionParticipants.id,
  sessionId: sessionParticipants.sessionId,
  restaurantId: sessionParticipants.restaurantId,
  deviceId: sessionParticipants.deviceId,
  displayName: sessionParticipants.displayName,
  color: sessionParticipants.color,
  emoji: sessionParticipants.emoji,
  role: sessionParticipants.role,
  status: sessionParticipants.status,
  isReady: sessionParticipants.isReady,
  locale: sessionParticipants.locale,
  createdByStaffUserId: sessionParticipants.createdByStaffUserId,
  joinedAt: sessionParticipants.joinedAt,
  leftAt: sessionParticipants.leftAt,
  billRequestedAt: sessionParticipants.billRequestedAt,
};

/** The statuses of a session people can still join and order in (GROUP_ORDERING §2). */
export const LIVE_SESSION_STATUSES = ['open', 'bill_requested'] as const satisfies SessionStatus[];

export function isLiveSession(session: Pick<SessionRow, 'status'>): boolean {
  return (LIVE_SESSION_STATUSES as readonly string[]).includes(session.status);
}

/**
 * The session as one person's phone has it (ADR-070; the owner, 2026-12-24). Where each phone orders
 * on its own, whoever asked for their bill has a table that asked for it, so nothing more is added
 * or sent from that phone, while the others' stays open and says nothing of it. A group's table is
 * one and the same for everybody.
 */
export function sessionSeenBy(
  session: SessionRow,
  person: Pick<ParticipantRow, 'billRequestedAt'>,
): SessionRow {
  if (session.groupOrdering || session.status !== 'open') return session;
  const { billRequestedAt } = person;
  return {
    ...session,
    status: billRequestedAt === null ? 'open' : 'bill_requested',
    billRequestedAt,
  };
}

export function toSessionView(row: SessionRow): SessionView {
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    isLocked: row.isLocked,
    hostParticipantId: row.hostParticipantId,
    orderingMode: row.orderingMode,
    groupOrdering: row.groupOrdering,
    openedAt: row.openedAt.toISOString(),
  };
}

export function toParticipantView(row: ParticipantRow): ParticipantView {
  return {
    id: row.id,
    displayName: row.displayName,
    color: row.color,
    emoji: row.emoji,
    role: row.role,
    status: row.status,
    isReady: row.isReady,
    locale: row.locale,
    joinedAt: row.joinedAt.toISOString(),
    addedByStaff: row.createdByStaffUserId !== null,
  };
}

export interface LockedTable {
  id: string;
  restaurantId: string;
  isActive: boolean;
  deleted: boolean;
}

/**
 * Locks a table's row for the rest of the transaction (`for update`). Every join at that table
 * takes the same lock first, so two phones scanning at once queue up: the second sees the session
 * the first opened (GROUP_ORDERING E1).
 */
export async function lockDiningTable(
  tx: DbExecutor,
  tableId: string,
): Promise<LockedTable | undefined> {
  const [row] = await tx
    .select({
      id: diningTables.id,
      restaurantId: diningTables.restaurantId,
      isActive: diningTables.isActive,
      deleted: sql<boolean>`${diningTables.deletedAt} is not null`,
    })
    .from(diningTables)
    .where(eq(diningTables.id, tableId))
    .for('update');
  return row;
}

export interface RestaurantJoinSettings {
  orderingMode: OrderingMode;
  lockNewJoinersDefault: boolean;
  groupOrderingEnabled: boolean;
}

/** The restaurant settings a new session starts from. */
export async function findRestaurantJoinSettings(
  tx: DbExecutor,
  restaurantId: string,
): Promise<RestaurantJoinSettings | undefined> {
  const [row] = await tx
    .select({
      orderingMode: restaurants.orderingMode,
      lockNewJoinersDefault: restaurants.lockNewJoinersDefault,
      groupOrderingEnabled: restaurants.groupOrderingEnabled,
    })
    .from(restaurants)
    .where(and(eq(restaurants.id, restaurantId), isNull(restaurants.deletedAt)));
  return row;
}

/** The table's open or bill-requested session, if any. */
export async function findLiveSessionByTable(
  tx: DbExecutor,
  tableId: string,
): Promise<SessionRow | undefined> {
  const [row] = await tx
    .select(sessionColumns)
    .from(tableSessions)
    .where(
      and(
        eq(tableSessions.tableId, tableId),
        inArray(tableSessions.status, [...LIVE_SESSION_STATUSES]),
      ),
    );
  return row;
}

export interface NewSession {
  organizationId: string;
  restaurantId: string;
  tableId: string;
  orderingMode: OrderingMode;
  /** The restaurant's group ordering now; off means each phone on its own (ADR-067). */
  groupOrdering: boolean;
  isLocked: boolean;
}

/**
 * Opens the table's session, or returns the one that is already live. The insert does nothing on
 * the partial unique index's conflict, so even a caller that skipped the table lock cannot make a
 * second live session (GROUP_ORDERING E1). `opened` says whether this call made it.
 */
export async function openTableSession(
  tx: DbExecutor,
  session: NewSession,
): Promise<{ session: SessionRow; opened: boolean }> {
  const [inserted] = await tx
    .insert(tableSessions)
    .values({
      organizationId: session.organizationId,
      restaurantId: session.restaurantId,
      tableId: session.tableId,
      orderingModeSnapshot: session.orderingMode,
      groupOrderingSnapshot: session.groupOrdering,
      // Nobody waits for a yes at a table where each phone orders on its own.
      isLocked: session.groupOrdering && session.isLocked,
    })
    .onConflictDoNothing({
      target: tableSessions.tableId,
      where: sql`status in ('open', 'bill_requested')`,
    })
    .returning(sessionColumns);
  if (inserted) return { session: inserted, opened: true };
  const live = await findLiveSessionByTable(tx, session.tableId);
  if (!live) throw new Error('a live session clashed on insert but cannot be found');
  return { session: live, opened: false };
}

/**
 * A session by ID; `forUpdate` locks its row until the transaction ends. `forShare` holds off
 * every change instead (each one bumps the row's version), so a reader's later queries in the same
 * transaction see the session as it was at this version.
 */
export async function findTableSession(
  tx: DbExecutor,
  sessionId: string,
  { forUpdate = false, forShare = false }: { forUpdate?: boolean; forShare?: boolean } = {},
): Promise<SessionRow | undefined> {
  const query = tx
    .select(sessionColumns)
    .from(tableSessions)
    .where(eq(tableSessions.id, sessionId));
  const [row] = forUpdate
    ? await query.for('update')
    : forShare
      ? await query.for('share')
      : await query;
  return row;
}

export interface SessionChanges {
  isLocked?: boolean;
  hostParticipantId?: string | null;
  /** Asking for the bill and reopening it (ADR-070); a session ends in `endTableSession`. */
  status?: (typeof LIVE_SESSION_STATUSES)[number];
  lbpRateSnapshot?: number | null;
  billRequestedAt?: Date | null;
  splitMode?: SplitMode;
  splitIncludeEveryone?: boolean;
  customSplit?: Record<string, number> | null;
}

/**
 * Applies `changes` and bumps the session's version by one: every change to a session or its
 * people goes through here once per transaction, and listeners resync on a gap (GROUP_ORDERING
 * §9).
 */
export async function bumpTableSession(
  tx: DbExecutor,
  sessionId: string,
  changes: SessionChanges = {},
): Promise<SessionRow> {
  const [row] = await tx
    .update(tableSessions)
    .set({ ...changes, version: sql`${tableSessions.version} + 1` })
    .where(eq(tableSessions.id, sessionId))
    .returning(sessionColumns);
  if (!row) throw new Error('session to bump not found');
  return row;
}

/** Everybody who ever joined the session, in the order they first joined. */
export async function listSessionParticipants(
  tx: DbExecutor,
  sessionId: string,
): Promise<ParticipantRow[]> {
  return tx
    .select(participantColumns)
    .from(sessionParticipants)
    .where(eq(sessionParticipants.sessionId, sessionId))
    .orderBy(asc(sessionParticipants.joinedAt), asc(sessionParticipants.id));
}

export async function findSessionParticipant(
  tx: DbExecutor,
  sessionId: string,
  participantId: string,
): Promise<ParticipantRow | undefined> {
  const [row] = await tx
    .select(participantColumns)
    .from(sessionParticipants)
    .where(
      and(eq(sessionParticipants.sessionId, sessionId), eq(sessionParticipants.id, participantId)),
    );
  return row;
}

export interface NewParticipant {
  organizationId: string;
  restaurantId: string;
  sessionId: string;
  /** Null for a guest without a phone, whom staff added (GROUP_ORDERING E16). */
  deviceId: string | null;
  displayName: string;
  color: string;
  emoji: string | null;
  role: ParticipantRole;
  status: Extract<ParticipantStatus, 'active' | 'pending_approval'>;
  locale: Locale;
  createdByStaffUserId?: string | null;
}

export async function insertSessionParticipant(
  tx: DbExecutor,
  participant: NewParticipant,
): Promise<ParticipantRow> {
  const [row] = await tx
    .insert(sessionParticipants)
    .values(participant)
    .returning(participantColumns);
  if (!row) throw new Error('participant insert returned no row');
  return row;
}

export interface ParticipantChanges {
  displayName?: string;
  color?: string;
  emoji?: string | null;
  isReady?: boolean;
  locale?: Locale;
  role?: ParticipantRole;
  status?: ParticipantStatus;
  /** Restarts the clock: a fresh request to join after being turned away. */
  rejoined?: boolean;
  /** Sets `left_at` to now; a participant who comes back has it cleared. */
  left?: boolean;
  /** Their own ask for the bill (ADR-070); null once staff let them order again. */
  billRequestedAt?: Date | null;
}

export async function updateSessionParticipant(
  tx: DbExecutor,
  participantId: string,
  { rejoined, left, ...changes }: ParticipantChanges,
): Promise<ParticipantRow> {
  const [row] = await tx
    .update(sessionParticipants)
    .set({
      ...changes,
      ...(rejoined ? { joinedAt: sql`now()` } : {}),
      // The clock, not the transaction's start: a payment recorded under the session's lock came
      // surely before or after it (P5-T03.a, ADR-072).
      ...(left === undefined ? {} : { leftAt: left ? sql`clock_timestamp()` : null }),
      lastSeenAt: sql`now()`,
    })
    .where(eq(sessionParticipants.id, participantId))
    .returning(participantColumns);
  if (!row) throw new Error('participant to update not found');
  return row;
}

/** Everybody orders again: no person's own ask for the bill stands any more (ADR-070). */
export async function clearPersonBillRequests(tx: DbExecutor, sessionId: string): Promise<void> {
  await tx
    .update(sessionParticipants)
    .set({ billRequestedAt: null })
    .where(
      and(
        eq(sessionParticipants.sessionId, sessionId),
        isNotNull(sessionParticipants.billRequestedAt),
      ),
    );
}

export interface WorkerOutboxEvent {
  organizationId: string;
  aggregateType: string;
  aggregateId: string;
  type: string;
  payload: Record<string, unknown>;
  rooms: readonly string[];
}

/**
 * Appends an outbox event without reading it back, for the worker (ADR-059): it may insert into
 * `outbox_events` (0016) but not select, and the worker's own `outbox.dispatch` job emits the row
 * within seconds. The API uses `OutboxService`, which also publishes after commit.
 */
export async function appendOutboxEvent(tx: DbExecutor, event: WorkerOutboxEvent): Promise<void> {
  await tx.insert(outboxEvents).values({
    organizationId: event.organizationId,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    type: event.type,
    payload: event.payload,
    room: [...event.rooms],
  });
}

export type JoinTimeoutOutcome =
  | { outcome: 'timed_out'; session: SessionRow; participant: ParticipantRow }
  | { outcome: 'skipped' };

/**
 * Turns away a join request nobody answered (ADR-059): only if the person is still waiting, in a
 * live session, and it is still the same request (`requestedAt` is its `joined_at`; asking again
 * after being turned away restarts the clock). The session's row is locked first, as the host's
 * approve and deny lock it, so the two cannot both decide.
 */
export async function timeOutJoinRequest(
  tx: DbExecutor,
  request: { sessionId: string; participantId: string; requestedAt: Date },
): Promise<JoinTimeoutOutcome> {
  const session = await findTableSession(tx, request.sessionId, { forUpdate: true });
  if (!session || !isLiveSession(session)) return { outcome: 'skipped' };
  const participant = await findSessionParticipant(tx, request.sessionId, request.participantId);
  if (participant?.status !== 'pending_approval') return { outcome: 'skipped' };
  // Timestamps keep microseconds; the job's ISO string keeps milliseconds.
  if (Math.abs(participant.joinedAt.getTime() - request.requestedAt.getTime()) >= 1) {
    return { outcome: 'skipped' };
  }
  const turnedAway = await updateSessionParticipant(tx, participant.id, {
    status: 'removed',
    left: true,
  });
  const bumped = await bumpTableSession(tx, session.id);
  return { outcome: 'timed_out', session: bumped, participant: turnedAway };
}
