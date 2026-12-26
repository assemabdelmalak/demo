import { z } from 'zod';

import { localizedTextViewSchema } from '../dto/restaurants.js';
import { ORDERING_MODES, SESSION_STATUSES } from '../enums.js';
import { sumMinor } from '../money/money.js';
import {
  participantViewSchema,
  sessionItemViewSchema,
  sessionRoundViewSchema,
  sessionViewSchema,
} from '../sessions.js';
import { floorCallSchema } from './calls.js';
import { MAX_LINE_QUANTITY } from './order-line.js';

/**
 * The staff's live floor and their decisions on rounds (P4-T09.a, ADR-064, ADR-063; GROUP_ORDERING
 * §3.3, §5.4, §12, E7). Staff accept a round, accept some of its lines (each refused line with a
 * reason the diner sees), or turn it all down; before deciding they may change a pending line's
 * quantity or take a line off. The rules are pure, so the API and the floor read them the same way.
 */

/** The longest reason for a refused line, in characters (like a line's note). */
export const MAX_REJECTION_REASON_LENGTH = 140;
/** The longest note for the kitchen on an accepted round. */
export const MAX_KITCHEN_NOTE_LENGTH = 140;
/** The most lines one decision names; a round is a handful of people's dishes. */
export const MAX_ROUND_DECISIONS = 200;
/** A table open this long is flagged on the floor ("Long-open table", GROUP_ORDERING §3.1). */
export const LONG_OPEN_HOURS = 4;

const reason = z.string().trim().min(1).max(MAX_REJECTION_REASON_LENGTH);

/** One line's decision: accepted, or refused with the reason the diner reads. */
export const roundLineDecisionSchema = z.strictObject({
  itemId: z.uuid(),
  accept: z.boolean(),
  /** Required when the line is refused; ignored when it is accepted. */
  reason: reason.nullable().optional(),
});
export type RoundLineDecision = z.infer<typeof roundLineDecisionSchema>;

/**
 * `POST /v1/restaurants/{rid}/rounds/{id}/decide` (API §3 "Staff and floor"): one decision for
 * every pending line of the round, no more and no fewer.
 */
export const decideRoundBodySchema = z
  .strictObject({
    decisions: z.array(roundLineDecisionSchema).min(1).max(MAX_ROUND_DECISIONS),
    /** A word for the kitchen ("table is in a hurry"); kept on the round. */
    kitchenNote: z.string().trim().max(MAX_KITCHEN_NOTE_LENGTH).nullable().optional(),
  })
  .superRefine((body, context) => {
    const seen = new Set<string>();
    body.decisions.forEach((decision, index) => {
      if (seen.has(decision.itemId)) {
        context.addIssue({
          code: 'custom',
          path: ['decisions', index, 'itemId'],
          message: 'Each line once',
        });
      }
      seen.add(decision.itemId);
      if (!decision.accept && !decision.reason) {
        context.addIssue({
          code: 'custom',
          path: ['decisions', index, 'reason'],
          message: 'Say why the line is not accepted',
        });
      }
    });
  });
export type DecideRoundBody = z.input<typeof decideRoundBodySchema>;

export const roundParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });
export const floorItemParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });

/** `PATCH /v1/restaurants/{rid}/session-items/{id}`: a pending line's quantity, before deciding. */
export const updatePendingLineBodySchema = z.strictObject({
  quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
});
export type UpdatePendingLineBody = z.infer<typeof updatePendingLineBodySchema>;

/** What a decision answers: the round, its lines as they are now, and the session's version. */
export const decideRoundResultSchema = z.object({
  session: sessionViewSchema,
  round: sessionRoundViewSchema,
  items: z.array(sessionItemViewSchema),
});
export type DecideRoundResult = z.infer<typeof decideRoundResultSchema>;

/** What a change to a pending line answers (its round, as the floor shows it). */
export const pendingLineResultSchema = z.object({
  session: sessionViewSchema,
  item: sessionItemViewSchema,
});
export type PendingLineResult = z.infer<typeof pendingLineResultSchema>;

/**
 * A pending line's total at a new quantity: the portion's price and its options as they were
 * sent, times the quantity (the same sum as `validateOrderLine`). Staff change how many, never
 * what a portion costs.
 */
export function lineTotalAt(
  line: { unitPriceMinor: number; optionsPriceMinor: number },
  quantity: number,
): number {
  return sumMinor(
    Array.from({ length: quantity }, () => line.unitPriceMinor + line.optionsPriceMinor),
  );
}

/** The round's status after staff decided every line (GROUP_ORDERING §3.3). */
export function decidedRoundStatus(
  decisions: readonly Pick<RoundLineDecision, 'accept'>[],
): 'accepted' | 'partially_accepted' | 'rejected' {
  const accepted = decisions.filter((decision) => decision.accept).length;
  if (accepted === decisions.length) return 'accepted';
  return accepted === 0 ? 'rejected' : 'partially_accepted';
}

/**
 * The round's own reason: when every line was turned down for the same reason ("reject all"),
 * that reason; otherwise null, and each refused line carries its own.
 */
export function roundRejectionReason(
  decisions: readonly Pick<RoundLineDecision, 'accept' | 'reason'>[],
): string | null {
  if (decisions.some((decision) => decision.accept)) return null;
  const reasons = new Set(decisions.map((decision) => decision.reason?.trim() ?? ''));
  const [only] = reasons;
  return reasons.size === 1 && only ? only : null;
}

/**
 * Whether the decisions name exactly the round's pending lines: a line added, taken off or
 * decided by someone else since the floor was read makes the decision out of date.
 */
export function decisionsMatchLines(
  decisions: readonly Pick<RoundLineDecision, 'itemId'>[],
  pendingItemIds: readonly string[],
): boolean {
  if (decisions.length !== pendingItemIds.length) return false;
  const pending = new Set(pendingItemIds);
  return decisions.every((decision) => pending.has(decision.itemId));
}

// ── The live floor (`GET /v1/restaurants/{rid}/live`) ────────────────────────────────────────

/** A table's live session as the floor's tile shows it. */
export const floorSessionSchema = z.object({
  id: z.uuid(),
  status: z.enum(SESSION_STATUSES),
  version: z.int().min(1),
  orderingMode: z.enum(ORDERING_MODES),
  groupOrdering: z.boolean(),
  isLocked: z.boolean(),
  openedAt: z.iso.datetime(),
  /**
   * When the bill was asked for; at an open table where each phone orders on its own, when the
   * first person still waiting for theirs asked (ADR-070).
   */
  billRequestedAt: z.iso.datetime().nullable(),
  /** People at the table now. */
  participantCount: z.int().min(0),
  /** People waiting for a yes to join a locked table. */
  waitingCount: z.int().min(0),
  pendingRoundCount: z.int().min(0),
  /** When the oldest round still waiting for staff was sent; null when none waits. */
  oldestPendingAt: z.iso.datetime().nullable(),
  /** Waiter calls staff have not marked done yet (P4-T11): open or on the way. */
  openCallCount: z.int().min(0),
});
export type FloorSession = z.infer<typeof floorSessionSchema>;

export const floorTableSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  areaId: z.uuid().nullable(),
  seats: z.int().nullable(),
  session: floorSessionSchema.nullable(),
});
export type FloorTable = z.infer<typeof floorTableSchema>;

export const floorAreaSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
});
export type FloorArea = z.infer<typeof floorAreaSchema>;

/**
 * A round waiting for staff, with its table, the people whose lines are in it and the lines
 * still pending. A line flagged `unavailable` was switched off (86) after it was sent: staff turn
 * it down with the reason filled in (GROUP_ORDERING §5.4).
 */
export const floorPendingRoundSchema = z.object({
  round: sessionRoundViewSchema,
  sessionId: z.uuid(),
  sessionVersion: z.int().min(1),
  tableId: z.uuid(),
  tableLabel: z.string(),
  /** Off: each phone at the table orders on its own, so the round is one person's (ADR-067). */
  groupOrdering: z.boolean(),
  people: z.array(participantViewSchema),
  items: z.array(sessionItemViewSchema),
});
export type FloorPendingRound = z.infer<typeof floorPendingRoundSchema>;

/**
 * A dish the kitchen marked ready, waiting for staff to take it to the table (P4-T10, ADR-064):
 * the floor lists them, oldest first, and marks each one served.
 */
export const floorReadyLineSchema = z.object({
  item: sessionItemViewSchema,
  sessionId: z.uuid(),
  tableId: z.uuid(),
  tableLabel: z.string(),
  roundNumber: z.int().min(1),
  /** Whose dish it is, so staff hand it to the right person. */
  personName: z.string(),
  /** When the kitchen marked it ready. */
  readyAt: z.iso.datetime(),
});
export type FloorReadyLine = z.infer<typeof floorReadyLineSchema>;

export const liveFloorSchema = z.object({
  /** When the server read it, so the floor's timers start from the server's clock. */
  at: z.iso.datetime(),
  areas: z.array(floorAreaSchema),
  tables: z.array(floorTableSchema),
  /** Oldest first: the one waiting longest is at the top. */
  pendingRounds: z.array(floorPendingRoundSchema),
  /** Dishes ready in the kitchen, oldest first, until staff mark them served (P4-T10). */
  readyLines: z.array(floorReadyLineSchema),
  /** Waiter calls not yet done, oldest first (P4-T11, ADR-065). */
  calls: z.array(floorCallSchema),
});
export type LiveFloor = z.infer<typeof liveFloorSchema>;

/** What a tile says first, most urgent first: a call, a round to decide, the bill, seated, free. */
export type FloorTileState = 'call' | 'pending' | 'bill' | 'seated' | 'free';

export function floorTileState(table: Pick<FloorTable, 'session'>): FloorTileState {
  const session = table.session;
  if (!session) return 'free';
  if (session.openCallCount > 0) return 'call';
  if (session.pendingRoundCount > 0) return 'pending';
  // Where each phone orders on its own, one person may wait for their bill at an open table.
  if (session.status === 'bill_requested' || session.billRequestedAt !== null) return 'bill';
  return 'seated';
}

/** Open for `LONG_OPEN_HOURS` or more at `now`. */
export function isLongOpen(session: Pick<FloorSession, 'openedAt'>, now: Date): boolean {
  return now.getTime() - Date.parse(session.openedAt) >= LONG_OPEN_HOURS * 60 * 60 * 1000;
}
