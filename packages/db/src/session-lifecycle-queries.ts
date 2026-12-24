import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';

import {
  type EndedSessionStatus,
  type ItemShareInput,
  type LifecycleLine,
  normalizeShares,
  OPEN_CALL_STATUSES,
  ORDERED_LINE_STATUSES,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import { sessionItems, sessionItemShares, tableSessions, waiterCalls } from './schema/sessions.js';
import {
  replaceItemShares,
  type SessionItemRow,
  sessionItemColumns,
} from './session-item-queries.js';
import { findTableSession, type SessionRow } from './session-queries.js';
import { type WaiterCallRow, waiterCallColumns } from './waiter-call-queries.js';

/**
 * A table session's life (P4-T12, ADR-065; GROUP_ORDERING §3.1, §3.4): a person leaving or being
 * removed, staff closing the table, the worker letting an idle one go, and the rating after. Every
 * function but `listIdleSessions` runs in the caller's tenant transaction, after it locked the
 * session's row.
 */

/** A line of the session still on record (not taken off), with who shares it. */
export interface LifecycleLineRow extends LifecycleLine {
  id: string;
}

/** Every line of the session but drafts taken off, with their shares: what the rules read. */
export async function listLifecycleLines(
  tx: DbExecutor,
  sessionId: string,
): Promise<LifecycleLineRow[]> {
  const lines = await tx
    .select({
      id: sessionItems.id,
      participantId: sessionItems.participantId,
      status: sessionItems.status,
    })
    .from(sessionItems)
    .where(and(eq(sessionItems.sessionId, sessionId), ne(sessionItems.status, 'removed')))
    .orderBy(asc(sessionItems.id));
  if (lines.length === 0) return [];
  const shares = await tx
    .select({
      itemId: sessionItemShares.sessionItemId,
      participantId: sessionItemShares.participantId,
      weight: sessionItemShares.weight,
    })
    .from(sessionItemShares)
    .where(
      inArray(
        sessionItemShares.sessionItemId,
        lines.map((line) => line.id),
      ),
    )
    .orderBy(asc(sessionItemShares.participantId));
  return lines.map((line) => ({
    ...line,
    shares: shares.filter((share) => share.itemId === line.id),
  }));
}

/**
 * Takes a person's drafts off the order when they leave or are removed: nobody can send them any
 * more. Answers the lines taken off.
 */
export async function removePersonDrafts(
  tx: DbExecutor,
  sessionId: string,
  participantId: string,
): Promise<SessionItemRow[]> {
  return tx
    .update(sessionItems)
    .set({ status: 'removed', statusChangedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(sessionItems.sessionId, sessionId),
        eq(sessionItems.participantId, participantId),
        eq(sessionItems.status, 'draft'),
      ),
    )
    .returning(sessionItemColumns);
}

/**
 * Takes a person who leaves out of the split of everyone else's drafts (GO §5.2: a split names
 * people at the table only). The rest of each split is stored as normalised again (the owner alone
 * is no split). Answers the IDs of the drafts whose split changed.
 */
export async function dropPersonFromDraftShares(
  tx: DbExecutor,
  line: { organizationId: string; restaurantId: string; sessionId: string },
  participantId: string,
): Promise<string[]> {
  const drafts = await tx
    .select({ id: sessionItems.id, ownerId: sessionItems.participantId })
    .from(sessionItems)
    .innerJoin(sessionItemShares, eq(sessionItemShares.sessionItemId, sessionItems.id))
    .where(
      and(
        eq(sessionItems.sessionId, line.sessionId),
        eq(sessionItems.status, 'draft'),
        eq(sessionItemShares.participantId, participantId),
        ne(sessionItems.participantId, participantId),
      ),
    )
    .orderBy(asc(sessionItems.id));
  for (const draft of drafts) {
    const shares: ItemShareInput[] = await tx
      .select({ participantId: sessionItemShares.participantId, weight: sessionItemShares.weight })
      .from(sessionItemShares)
      .where(eq(sessionItemShares.sessionItemId, draft.id));
    const rest = normalizeShares(
      draft.ownerId,
      shares.filter((share) => share.participantId !== participantId),
    );
    await replaceItemShares(
      tx,
      { organizationId: line.organizationId, restaurantId: line.restaurantId, itemId: draft.id },
      rest.ok ? rest.shares : [],
    );
  }
  return drafts.map((draft) => draft.id);
}

/**
 * Ends a live session (GO §3.1): `closed` by staff (who, and why when given) or `abandoned` by the
 * worker. Bumps the version once, like every change, so phones that missed the event re-read and
 * learn it from the `410`.
 */
export async function endTableSession(
  tx: DbExecutor,
  sessionId: string,
  end: {
    status: EndedSessionStatus;
    closedByUserId?: string | null;
    closeReason?: string | null;
    /** A manager closed it with money still to pay (GO §8). */
    forceClosed?: boolean;
  },
): Promise<SessionRow> {
  await tx
    .update(tableSessions)
    .set({
      status: end.status,
      closedAt: sql`now()`,
      closedByUserId: end.closedByUserId ?? null,
      closeReason: end.closeReason ?? null,
      forceClosed: end.forceClosed ?? false,
      version: sql`${tableSessions.version} + 1`,
    })
    .where(eq(tableSessions.id, sessionId));
  const row = await findTableSession(tx, sessionId);
  if (!row) throw new Error('session to end not found');
  return row;
}

/**
 * Cancels the calls staff had not marked done when the table ends: nobody is there to go to.
 * Answers the calls cancelled.
 */
export async function cancelOpenSessionCalls(
  tx: DbExecutor,
  sessionId: string,
): Promise<WaiterCallRow[]> {
  return tx
    .update(waiterCalls)
    .set({ status: 'cancelled' })
    .where(
      and(eq(waiterCalls.sessionId, sessionId), inArray(waiterCalls.status, OPEN_CALL_STATUSES)),
    )
    .returning(waiterCallColumns);
}

/**
 * Whether the session has a line that was sent and is still on the order (GO §3.1), `participantId`'s
 * own when it is given.
 */
export async function hasOrderedSessionLines(
  tx: DbExecutor,
  sessionId: string,
  participantId?: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: sessionItems.id })
    .from(sessionItems)
    .where(
      and(
        eq(sessionItems.sessionId, sessionId),
        inArray(sessionItems.status, ORDERED_LINE_STATUSES),
        participantId === undefined ? undefined : eq(sessionItems.participantId, participantId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Whether a round of the session still waits for staff to accept or decline it. */
export async function hasPendingRounds(tx: DbExecutor, sessionId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: sessionItems.id })
    .from(sessionItems)
    .where(and(eq(sessionItems.sessionId, sessionId), eq(sessionItems.status, 'pending_approval')))
    .limit(1);
  return row !== undefined;
}

/**
 * Keeps one person's rating of their visit (1–5) on the session: a second rating replaces the
 * first. Only the rating is kept, never words: the session's `feedback` holds
 * `{ participantId, rating }` entries.
 */
export async function recordSessionFeedback(
  tx: DbExecutor,
  sessionId: string,
  participantId: string,
  rating: number,
): Promise<void> {
  const entry = JSON.stringify([{ participantId, rating }]);
  await tx
    .update(tableSessions)
    .set({
      feedback: sql`coalesce(
        (select jsonb_agg(e) from jsonb_array_elements(${tableSessions.feedback}) e
          where e->>'participantId' <> ${participantId}),
        '[]'::jsonb
      ) || ${entry}::jsonb`,
    })
    .where(eq(tableSessions.id, sessionId));
}

// ── The worker's housekeeping ────────────────────────────────────────────────────────────────

/** A live session that may be idle, in its organisation (read across organisations). */
export interface IdleSessionCandidate {
  organizationId: string;
  sessionId: string;
}

/**
 * Open sessions with no change since `idleBefore` and nothing sent still on the order, across every
 * organisation, oldest change first (migration `0021`'s `worker_idle_table_sessions`, which only
 * the worker may run). Each one is checked again under its lock before it is let go.
 */
export async function listIdleSessions(
  db: DbExecutor,
  idleBefore: Date,
  limit: number,
): Promise<IdleSessionCandidate[]> {
  const result = await db.execute<{ organization_id: string; session_id: string }>(
    sql`select organization_id, session_id from worker_idle_table_sessions(${idleBefore.toISOString()}::timestamptz, ${limit})`,
  );
  return result.rows.map((row) => ({
    organizationId: row.organization_id,
    sessionId: row.session_id,
  }));
}

export type AbandonOutcome =
  | { outcome: 'abandoned'; session: SessionRow; cancelledCalls: WaiterCallRow[] }
  | { outcome: 'skipped' };

/**
 * Lets an idle session go (GO §3.1), in its organisation's transaction: only if it is still open,
 * unchanged since `idleBefore` and has nothing sent on the order, checked after its row is locked,
 * so a change that commits first keeps the table, and one that comes after finds it ended.
 */
export async function abandonIdleSession(
  tx: DbExecutor,
  sessionId: string,
  idleBefore: Date,
): Promise<AbandonOutcome> {
  const session = await findTableSession(tx, sessionId, { forUpdate: true });
  if (session?.status !== 'open') return { outcome: 'skipped' };
  const [fresh] = await tx
    .select({ updatedAt: tableSessions.updatedAt })
    .from(tableSessions)
    .where(eq(tableSessions.id, sessionId));
  if (!fresh || fresh.updatedAt >= idleBefore) return { outcome: 'skipped' };
  if (await hasOrderedSessionLines(tx, sessionId)) return { outcome: 'skipped' };
  const cancelledCalls = await cancelOpenSessionCalls(tx, sessionId);
  const ended = await endTableSession(tx, sessionId, { status: 'abandoned', closeReason: 'idle' });
  return { outcome: 'abandoned', session: ended, cancelledCalls };
}
