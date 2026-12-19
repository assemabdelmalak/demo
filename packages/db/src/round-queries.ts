import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';

import { type RoundStatus, type SessionRoundView } from '@radd/shared';

import { type DbExecutor } from './client.js';
import {
  orderRounds,
  sessionItems,
  sessionItemShares,
  sessionParticipants,
} from './schema/sessions.js';
import {
  type ItemShare,
  type LinePriceValues,
  sessionItemColumns,
  type SessionItemRow,
} from './session-item-queries.js';
import { type ParticipantRow, participantColumns } from './session-queries.js';

/**
 * Rounds: a batch of lines sent to the restaurant together (P4-T08.a, ADR-063; GROUP_ORDERING
 * §3.3, §5.3). Every function runs in the caller's tenant transaction, after it locked the
 * session's row, so two sends at one table never get the same number or the same line.
 */

export interface RoundRow {
  id: string;
  sessionId: string;
  number: number;
  status: RoundStatus;
  submittedByParticipantId: string | null;
  submittedAt: Date;
  decidedAt: Date | null;
  rejectionReason: string | null;
}

const roundColumns = {
  id: orderRounds.id,
  sessionId: orderRounds.sessionId,
  number: orderRounds.number,
  status: orderRounds.status,
  submittedByParticipantId: orderRounds.submittedByParticipantId,
  submittedAt: orderRounds.submittedAt,
  decidedAt: orderRounds.decidedAt,
  rejectionReason: orderRounds.rejectionReason,
};

export function toRoundView(row: RoundRow): SessionRoundView {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    submittedAt: row.submittedAt.toISOString(),
    submittedByParticipantId: row.submittedByParticipantId,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
  };
}

/** The round this person sent with this Idempotency-Key, if they did (GROUP_ORDERING E11). */
export async function findRoundByMutation(
  tx: DbExecutor,
  participantId: string,
  clientMutationId: string,
): Promise<RoundRow | undefined> {
  const [row] = await tx
    .select(roundColumns)
    .from(orderRounds)
    .where(
      and(
        eq(orderRounds.submittedByParticipantId, participantId),
        eq(orderRounds.clientMutationId, clientMutationId),
      ),
    );
  return row;
}

/** The drafts of these people at the session, oldest first (IDs are UUIDv7). */
export async function listDraftLines(
  tx: DbExecutor,
  sessionId: string,
  participantIds: readonly string[],
): Promise<SessionItemRow[]> {
  if (participantIds.length === 0) return [];
  return tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(
      and(
        eq(sessionItems.sessionId, sessionId),
        eq(sessionItems.status, 'draft'),
        inArray(sessionItems.participantId, [...participantIds]),
      ),
    )
    .orderBy(asc(sessionItems.id));
}

/**
 * Puts a draft at the menu's price now and remembers what it was before, for the person to
 * confirm (E6). A line re-priced twice keeps its first "from".
 */
export async function repriceDraftLine(
  tx: DbExecutor,
  itemId: string,
  prices: LinePriceValues,
  fromMinor: number,
): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    .set({
      unitPriceMinor: prices.unitPriceMinor,
      optionsPriceMinor: prices.optionsPriceMinor,
      lineTotalMinor: prices.lineTotalMinor,
      priceChangedFromMinor: fromMinor,
      updatedAt: sql`now()`,
    })
    .where(eq(sessionItems.id, itemId))
    .returning(sessionItemColumns);
  if (!row) throw new Error('line to re-price not found');
  return row;
}

export interface NewRound {
  organizationId: string;
  restaurantId: string;
  sessionId: string;
  status: Extract<RoundStatus, 'pending_approval' | 'accepted'>;
  submittedByParticipantId: string;
  /** Null for a round staff made (P4-T09.b): the line's own key guards a retry. */
  clientMutationId: string | null;
  /** Staff who added the round's line for the person (P4-T09.b). */
  submittedByUserId?: string | null;
  /** Staff decided it as they made it (P4-T09.b). */
  decidedByUserId?: string | null;
}

/**
 * Numbers and writes a round: one more than the session's highest, read under the session's row
 * lock the caller holds. A round that goes straight to the kitchen is decided when it is sent.
 */
export async function insertRound(tx: DbExecutor, round: NewRound): Promise<RoundRow> {
  const [last] = await tx
    .select({ number: max(orderRounds.number) })
    .from(orderRounds)
    .where(eq(orderRounds.sessionId, round.sessionId));
  const [row] = await tx
    .insert(orderRounds)
    .values({
      ...round,
      number: (last?.number ?? 0) + 1,
      ...(round.status === 'accepted' ? { decidedAt: sql`now()` } : {}),
    })
    .returning(roundColumns);
  if (!row) throw new Error('round insert returned no row');
  return row;
}

/**
 * Sends lines in a round: each takes the round's ID and status, and any pending price change is
 * settled, since the sender confirmed it.
 */
export async function sendLines(
  tx: DbExecutor,
  itemIds: readonly string[],
  roundId: string,
  status: Extract<RoundStatus, 'pending_approval' | 'accepted'>,
): Promise<void> {
  if (itemIds.length === 0) return;
  await tx
    .update(sessionItems)
    .set({
      roundId,
      status,
      statusChangedAt: sql`now()`,
      priceChangedFromMinor: null,
      updatedAt: sql`now()`,
    })
    .where(and(inArray(sessionItems.id, [...itemIds]), eq(sessionItems.status, 'draft')));
}

/** A round's lines with their shares, oldest first, as the phone and the floor show them. */
export async function listRoundLines(
  tx: DbExecutor,
  roundId: string,
): Promise<{ row: SessionItemRow; shares: ItemShare[] }[]> {
  const rows = await tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(eq(sessionItems.roundId, roundId))
    .orderBy(asc(sessionItems.id));
  if (rows.length === 0) return [];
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
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(sessionItemShares.participantId));
  return rows.map((row) => ({
    row,
    shares: shares
      .filter((share) => share.itemId === row.id)
      .map((share) => ({ participantId: share.participantId, weight: share.weight })),
  }));
}

/**
 * Says these people are no longer ready: what they were ready with was just sent, and their next
 * drafts wait for a new "I'm ready". Returns the people it changed.
 */
export async function clearReady(
  tx: DbExecutor,
  sessionId: string,
  participantIds: readonly string[],
): Promise<ParticipantRow[]> {
  if (participantIds.length === 0) return [];
  return tx
    .update(sessionParticipants)
    .set({ isReady: false })
    .where(
      and(
        eq(sessionParticipants.sessionId, sessionId),
        eq(sessionParticipants.isReady, true),
        inArray(sessionParticipants.id, [...participantIds]),
      ),
    )
    .returning(participantColumns);
}
