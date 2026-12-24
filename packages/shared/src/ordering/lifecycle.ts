import { z } from 'zod';

import { type ParticipantStatus, type SessionItemStatus, type SessionStatus } from '../enums.js';
import { sessionViewSchema } from '../sessions.js';
import { billReasonSchema } from './bill.js';
import { isGuestDisplayName } from './calls.js';

/**
 * A table session's life (P4-T12, ADR-065; GROUP_ORDERING §3.1, §3.4, E2, E3, E13, E15): a person
 * leaves or is removed, the host's role moves on, staff close the table, the worker's
 * `sessions.housekeeping` lets an idle table go, and a phone at a closed table shows the thank-you
 * screen with a 1–5 rating. The rules are pure, so the API, the worker, the phone and the console
 * read them the same way.
 */

/** A table with nothing sent and no change for this long is let go (`abandoned`, GO §3.1). */
export const SESSION_IDLE_MINUTES = 90;

/** How often the worker's `sessions.housekeeping` runs. */
export const SESSION_HOUSEKEEPING_EVERY_MINUTES = 5;

/** Sessions one housekeeping run lets go at most; the rest wait for the next run. */
export const SESSION_HOUSEKEEPING_BATCH = 200;

/** A session that has ended: staff closed it, or nobody used it for a while (GO §3.1). */
export const ENDED_SESSION_STATUSES = ['closed', 'abandoned'] as const satisfies SessionStatus[];
export type EndedSessionStatus = (typeof ENDED_SESSION_STATUSES)[number];

export function isEndedSession(status: SessionStatus): status is EndedSessionStatus {
  return (ENDED_SESSION_STATUSES as readonly string[]).includes(status);
}

/**
 * Lines the table sent that are still on its order: waiting for staff, or taken on by the
 * restaurant (GO §3.2). A person who has one, as its owner or a sharer, stays on the bill: the host
 * cannot remove them, staff move their dishes first (GO §3.4), and the worker never lets the table
 * go (GO §3.1). Drafts, lines turned down, voided or taken off do not count.
 */
export const ORDERED_LINE_STATUSES = [
  'pending_approval',
  'accepted',
  'preparing',
  'ready',
  'served',
] as const satisfies SessionItemStatus[];

export function isOrderedLine(status: SessionItemStatus): boolean {
  return (ORDERED_LINE_STATUSES as readonly string[]).includes(status);
}

/** A line as the rules below need it: its owner, its status and who shares it. */
export interface LifecycleLine {
  participantId: string;
  status: SessionItemStatus;
  shares: readonly { participantId: string }[];
}

/** Whether the person owns or shares a line that was sent and is still on the order. */
export function hasOrderedLines(participantId: string, lines: readonly LifecycleLine[]): boolean {
  return lines.some(
    (line) =>
      isOrderedLine(line.status) &&
      (line.participantId === participantId ||
        line.shares.some((share) => share.participantId === participantId)),
  );
}

/** A person as the host rules need them. */
export interface HostCandidate {
  id: string;
  status: ParticipantStatus;
  displayName: string;
  joinedAt: string | Date;
  /** A guest without a phone, whom staff added (E16): never the host. */
  addedByStaff: boolean;
}

const joinedTime = (person: HostCandidate) =>
  typeof person.joinedAt === 'string' ? Date.parse(person.joinedAt) : person.joinedAt.getTime();

/**
 * Who becomes the host when the host leaves or is removed (E2): the earliest-joined person still at
 * the table with a phone, other than `leavingId`. A guest without a phone answers nothing, and a
 * phone that only called staff ("Guest", P4-T11) never leads the table, so neither is picked. Null
 * when nobody fits: the next person to join becomes the host.
 */
export function nextHost(people: readonly HostCandidate[], leavingId: string): string | null {
  const candidates = people
    .filter(
      (person) =>
        person.id !== leavingId &&
        person.status === 'active' &&
        !person.addedByStaff &&
        !isGuestDisplayName(person.displayName),
    )
    .sort((a, b) => joinedTime(a) - joinedTime(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return candidates[0]?.id ?? null;
}

/**
 * Whether the host may remove this person (GO §3.4, §6): someone else at the table, not waiting
 * (the host answers a waiting person with "Not now"), with nothing sent of theirs or shared with
 * them still on the order.
 */
export function hostCanRemove(
  person: Pick<HostCandidate, 'id' | 'status'>,
  hostId: string | null,
  lines: readonly LifecycleLine[],
): boolean {
  return person.id !== hostId && person.status === 'active' && !hasOrderedLines(person.id, lines);
}

/**
 * Whether staff may remove this person from the table detail (GO §3.4): someone at the table or
 * waiting to join, whose sent dishes (theirs or shared) were first moved to someone else.
 */
export function staffCanRemove(
  person: Pick<HostCandidate, 'id' | 'status'>,
  lines: readonly LifecycleLine[],
): boolean {
  return (
    (person.status === 'active' || person.status === 'pending_approval') &&
    !hasOrderedLines(person.id, lines)
  );
}

// ── Requests and answers ─────────────────────────────────────────────────────────────────────

/** `POST /v1/public/sessions/{sid}/feedback`: how the visit was, once the table closed. */
export const sessionFeedbackBodySchema = z.strictObject({
  rating: z.int().min(1).max(5),
});
export type SessionFeedbackBody = z.input<typeof sessionFeedbackBodySchema>;

/** What the rating answers: the rating kept for this person (a second one replaces the first). */
export const sessionFeedbackResultSchema = z.object({
  rating: z.int().min(1).max(5),
});
export type SessionFeedbackResult = z.infer<typeof sessionFeedbackResultSchema>;

/** `POST /v1/restaurants/{rid}/sessions/{sid}/participants/{pid}/remove`. */
export const staffSessionParticipantParamsSchema = z.strictObject({
  rid: z.uuid(),
  sid: z.uuid(),
  pid: z.uuid(),
});

/**
 * `POST /v1/restaurants/{rid}/sessions/{sid}/close` (P5-T04.a, ADR-073; GROUP_ORDERING §8). With
 * nothing in it, the table closes only when everybody's part is paid.
 */
export const closeSessionBodySchema = z
  .strictObject({
    /** A manager closes with money still to pay, and says why. */
    force: z.boolean().optional(),
    reason: billReasonSchema.optional(),
    /** Staff gave back what somebody had paid above their part. */
    overpaidReturned: z.boolean().optional(),
  })
  .refine((body) => (body.force === true) === (body.reason !== undefined), {
    path: ['reason'],
    error: 'A reason goes with closing a table that still owes, and only with it',
  });
export type CloseSessionBody = z.input<typeof closeSessionBodySchema>;

/** The session as it ended. */
export const closeSessionResultSchema = z.object({
  session: sessionViewSchema,
});
export type CloseSessionResult = z.infer<typeof closeSessionResultSchema>;
