import { and, asc, eq, inArray, ne } from 'drizzle-orm';

import {
  type SessionBillSummary,
  type SessionItemView,
  type SessionRoundView,
  type SessionWaiterCallView,
  type SplitMode,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import {
  orderRounds,
  sessionItems,
  sessionItemShares,
  tableSessions,
  waiterCalls,
} from './schema/sessions.js';

/**
 * What `GET /public/sessions/{sid}/state` reads besides the session and its people (P4-T04,
 * ADR-061; API §6). Runs in the caller's tenant transaction, at the same snapshot as the session
 * row it was given, so every part belongs to one version.
 */
export interface SessionStateRest {
  splitMode: SplitMode;
  lbpRateSnapshot: number | null;
  items: SessionItemView[];
  rounds: SessionRoundView[];
  waiterCalls: SessionWaiterCallView[];
  /** Bills come with Phase 5. */
  billSummary: SessionBillSummary | null;
}

export async function readSessionStateRest(
  tx: DbExecutor,
  sessionId: string,
): Promise<SessionStateRest> {
  const [session] = await tx
    .select({
      splitMode: tableSessions.splitMode,
      lbpRateSnapshot: tableSessions.lbpRateSnapshot,
    })
    .from(tableSessions)
    .where(eq(tableSessions.id, sessionId));
  if (!session) throw new Error('session to read not found');

  // Drafts taken off the order are gone for everyone; everything else stays on the table's tab.
  // UUIDv7 IDs sort by creation, so `id` is the order lines were added in.
  const items = await tx
    .select({
      id: sessionItems.id,
      participantId: sessionItems.participantId,
      menuItemId: sessionItems.menuItemId,
      variantId: sessionItems.variantId,
      quantity: sessionItems.quantity,
      optionIds: sessionItems.optionIds,
      removedIngredientIds: sessionItems.removedIngredientIds,
      note: sessionItems.note,
      unitPriceMinor: sessionItems.unitPriceMinor,
      optionsPriceMinor: sessionItems.optionsPriceMinor,
      lineTotalMinor: sessionItems.lineTotalMinor,
      name: sessionItems.nameSnapshot,
      optionsSnapshot: sessionItems.optionsSnapshot,
      status: sessionItems.status,
      roundId: sessionItems.roundId,
    })
    .from(sessionItems)
    .where(and(eq(sessionItems.sessionId, sessionId), ne(sessionItems.status, 'removed')))
    .orderBy(asc(sessionItems.id));

  const shares =
    items.length === 0
      ? []
      : await tx
          .select({
            itemId: sessionItemShares.sessionItemId,
            participantId: sessionItemShares.participantId,
            weight: sessionItemShares.weight,
          })
          .from(sessionItemShares)
          .where(
            inArray(
              sessionItemShares.sessionItemId,
              items.map((item) => item.id),
            ),
          )
          .orderBy(asc(sessionItemShares.sessionItemId), asc(sessionItemShares.participantId));
  const sharesByItem = new Map<string, { participantId: string; weight: number }[]>();
  for (const share of shares) {
    const list = sharesByItem.get(share.itemId) ?? [];
    list.push({ participantId: share.participantId, weight: share.weight });
    sharesByItem.set(share.itemId, list);
  }

  const rounds = await tx
    .select({
      id: orderRounds.id,
      number: orderRounds.number,
      status: orderRounds.status,
      submittedAt: orderRounds.submittedAt,
      decidedAt: orderRounds.decidedAt,
      rejectionReason: orderRounds.rejectionReason,
    })
    .from(orderRounds)
    .where(eq(orderRounds.sessionId, sessionId))
    .orderBy(asc(orderRounds.number));

  const calls = await tx
    .select({
      id: waiterCalls.id,
      type: waiterCalls.type,
      status: waiterCalls.status,
      createdAt: waiterCalls.createdAt,
    })
    .from(waiterCalls)
    .where(eq(waiterCalls.sessionId, sessionId))
    .orderBy(asc(waiterCalls.createdAt), asc(waiterCalls.id));

  return {
    splitMode: session.splitMode,
    lbpRateSnapshot: session.lbpRateSnapshot,
    items: items.map((item) => ({
      ...item,
      shares: sharesByItem.get(item.id) ?? [],
      // Checked against the live menu when ordering lands (P4-T05.b, P4-T08.a).
      flags: [],
    })),
    rounds: rounds.map((round) => ({
      ...round,
      submittedAt: round.submittedAt.toISOString(),
      decidedAt: round.decidedAt?.toISOString() ?? null,
    })),
    waiterCalls: calls.map((call) => ({ ...call, createdAt: call.createdAt.toISOString() })),
    billSummary: null,
  };
}
