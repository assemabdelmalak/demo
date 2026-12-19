import { z } from 'zod';

import { WAITER_CALL_TYPES, type WaiterCallStatus, type WaiterCallType } from '../enums.js';
import { UI_LOCALES, type UiLocale } from '../i18n.js';
import {
  participantViewSchema,
  sessionViewSchema,
  sessionWaiterCallViewSchema,
} from '../sessions.js';

/**
 * Waiter calls (P4-T11, ADR-065; GROUP_ORDERING §4; API §3 and §8): a phone at a table asks for
 * the waiter, water, the bill or help with an allergy; staff say they are on the way and then
 * mark it done. A phone that has not joined the table may call too: it joins silently as "Guest"
 * where joining would let it straight in, and otherwise calls for the table without a person.
 * The rules are pure, so the API, the phone and the floor read them the same way.
 */

/** One call of each kind per person (or per phone, before joining) a minute (API §8). */
export const WAITER_CALL_INTERVAL_SECONDS = 60;
/** The longest note on a call, in characters (the column's own limit). */
export const MAX_WAITER_CALL_NOTE_LENGTH = 140;

/**
 * The calls a phone offers, in the order it shows them. `other` stays for the assistant (P7),
 * which may call staff with a note. In Phase 4, "the bill" only tells staff (open question 3).
 */
export const DINER_CALL_TYPES = [
  'call_waiter',
  'water',
  'request_bill',
  'allergy_help',
] as const satisfies readonly WaiterCallType[];
export type DinerCallType = (typeof DINER_CALL_TYPES)[number];

/** Statuses of a call staff still have to deal with: shown on the floor and on the phone. */
export const OPEN_CALL_STATUSES = ['open', 'acknowledged'] as const satisfies WaiterCallStatus[];

export function isOpenCall(call: { status: WaiterCallStatus }): boolean {
  return (OPEN_CALL_STATUSES as readonly string[]).includes(call.status);
}

/**
 * The name a phone gets when it joins silently by calling (GROUP_ORDERING §4): in the phone's
 * language, so the people at the table read it in theirs too. A person still called this takes
 * the name they type when they join properly (ADR-065).
 */
export const GUEST_DISPLAY_NAMES: Readonly<Record<UiLocale, string>> = { en: 'Guest', ar: 'ضيف' };

export function guestDisplayName(locale: UiLocale): string {
  return GUEST_DISPLAY_NAMES[locale];
}

/** Whether a person still has the name a silent join gave them. */
export function isGuestDisplayName(name: string): boolean {
  return Object.values(GUEST_DISPLAY_NAMES).includes(name);
}

const note = z.string().trim().min(1).max(MAX_WAITER_CALL_NOTE_LENGTH);

/** `POST /v1/public/sessions/{sid}/waiter-calls`: a person at the table calls staff. */
export const waiterCallBodySchema = z.strictObject({
  type: z.enum(WAITER_CALL_TYPES),
  note: note.nullable().optional(),
});
export type WaiterCallBody = z.input<typeof waiterCallBodySchema>;

/**
 * `POST /v1/public/tables/{qrToken}/waiter-calls`: a phone that has not joined calls staff. The
 * language names the silent "Guest" (and is kept on the person, as a join keeps it).
 */
export const tableWaiterCallBodySchema = waiterCallBodySchema.extend({
  locale: z.enum(UI_LOCALES),
});
export type TableWaiterCallBody = z.input<typeof tableWaiterCallBodySchema>;

/** What a call from a person at the table answers: the call, and the session's version after it. */
export const waiterCallResultSchema = z.object({
  session: sessionViewSchema,
  call: sessionWaiterCallViewSchema,
});
export type WaiterCallResult = z.infer<typeof waiterCallResultSchema>;

/**
 * What a call without joining answers. `participant` and `token` are the silent "Guest" (or the
 * phone's own person, when it was already at the table); both null when the call was made for
 * the table without a person (a locked table, or a phone the table turned away).
 */
export const tableWaiterCallResultSchema = waiterCallResultSchema.extend({
  participant: participantViewSchema.nullable(),
  token: z.string().nullable(),
});
export type TableWaiterCallResult = z.infer<typeof tableWaiterCallResultSchema>;

export const waiterCallParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });

/** A call as the floor lists it: its table and who called, oldest first. */
export const floorCallSchema = z.object({
  call: sessionWaiterCallViewSchema,
  sessionId: z.uuid(),
  tableId: z.uuid(),
  tableLabel: z.string(),
  /** The caller's name; null for a call made for the table without a person. */
  personName: z.string().nullable(),
  note: z.string().nullable(),
});
export type FloorCall = z.infer<typeof floorCallSchema>;

/** What staff's "On my way" and "Done" answer. */
export const staffWaiterCallResultSchema = waiterCallResultSchema;
export type StaffWaiterCallResult = WaiterCallResult;

/**
 * Where a call moves when staff act on it: "On my way" from `open`, "Done" from `open` or
 * `acknowledged`. Null: nothing to do, it is already there (a second tablet, a retry); `false`:
 * the call is over, so "On my way" is refused once it is done, and anything once it was cancelled.
 */
export function nextCallStatus(
  status: WaiterCallStatus,
  action: 'ack' | 'resolve',
): 'acknowledged' | 'resolved' | null | false {
  if (status === 'cancelled') return false;
  if (action === 'resolve') return status === 'resolved' ? null : 'resolved';
  if (status === 'resolved') return false;
  return status === 'open' ? 'acknowledged' : null;
}
