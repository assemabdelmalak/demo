import { z } from 'zod';

import {
  ORDERING_MODES,
  PARTICIPANT_ROLES,
  PARTICIPANT_STATUSES,
  ROUND_STATUSES,
  SESSION_ITEM_STATUSES,
  SESSION_STATUSES,
  SPLIT_MODES,
  WAITER_CALL_STATUSES,
  WAITER_CALL_TYPES,
} from './enums.js';
import { LOCALES, UI_LOCALES } from './i18n.js';

/**
 * Table sessions: joining a table (P4-T02.a, ADR-059; GROUP_ORDERING §3.4 and §4, API §3 and §6).
 * One live session per table; each phone is one participant; the first is the host; a locked
 * table lets a new person in only on the host's (or staff's) yes, and an unanswered request is
 * turned away after `JOIN_APPROVAL_TIMEOUT_SECONDS`.
 */

/** People a session holds at once, waiting ones included (GROUP_ORDERING §4.6). */
export const MAX_SESSION_PARTICIPANTS = 20;

/** An unanswered join request on a locked table is turned away after this (GROUP_ORDERING §3.4). */
export const JOIN_APPROVAL_TIMEOUT_SECONDS = 120;

/** Joins one device may make in a minute (API §8). */
export const JOINS_PER_DEVICE_PER_MINUTE = 5;

/** How long a participant token lasts (API §2); a closed session refuses it sooner. */
export const PARTICIPANT_TOKEN_TTL_SECONDS = 12 * 60 * 60;

/** The participant palette (UX §3): distinct on light and dark, assigned in this order. */
export const PARTICIPANT_COLORS = [
  '#E4572E',
  '#17BEBB',
  '#FFC914',
  '#76B041',
  '#2E86AB',
  '#A23B72',
  '#F18F01',
  '#6A4C93',
  '#1B998B',
  '#C5283D',
  '#3D5A80',
  '#8AC926',
] as const;
export type ParticipantColor = (typeof PARTICIPANT_COLORS)[number];

/**
 * The colour for a new person: the first one nobody at the table has (GROUP_ORDERING §4.2). With
 * all twelve taken (a table of more than twelve), the one the fewest people have, earliest first.
 */
export function pickParticipantColor(inUse: readonly string[]): ParticipantColor {
  const counts = new Map<string, number>();
  for (const color of inUse)
    counts.set(color.toUpperCase(), (counts.get(color.toUpperCase()) ?? 0) + 1);
  let best: ParticipantColor = PARTICIPANT_COLORS[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const color of PARTICIPANT_COLORS) {
    const count = counts.get(color) ?? 0;
    if (count < bestCount) {
      best = color;
      bestCount = count;
    }
    if (count === 0) break;
  }
  return best;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first character a person sees for a name (an avatar's letter or emoji), upper-cased. */
export function participantInitial(displayName: string): string {
  const first = graphemes.segment(displayName.trim())[Symbol.iterator]().next();
  return first.done ? '?' : first.value.segment.toUpperCase();
}

// Control characters and the bidirectional overrides and isolates: a name like
// "\u202Eevil" would render reversed beside other people's names and could pass for someone else.
const FORBIDDEN_IN_NAMES = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

/**
 * A display name (GROUP_ORDERING §4.2): what the table and the staff see. Whitespace runs become
 * one space and the ends are trimmed; then 1 to 24 characters (code points, as the database's
 * `char_length` counts them). Any script and emoji are welcome.
 */
export const participantNameSchema = z
  .string()
  .transform((value) => value.normalize('NFC').replace(/\s+/gu, ' ').trim())
  .pipe(
    z
      .string()
      .refine((value) => Array.from(value).length >= 1, { error: 'Enter a name' })
      .refine((value) => Array.from(value).length <= 24, { error: 'At most 24 characters' })
      .refine((value) => !FORBIDDEN_IN_NAMES.test(value), { error: 'Not allowed in a name' }),
  );

/** One emoji, shown beside the name (UX §6.4). */
export const participantEmojiSchema = z
  .string()
  .max(16)
  .refine(
    (value) =>
      /^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u.test(value) &&
      /\p{Extended_Pictographic}/u.test(value) &&
      [...graphemes.segment(value)].length === 1,
    { error: 'One emoji' },
  );

/** `POST /v1/public/tables/{qrToken}/join`. */
export const joinTableBodySchema = z.strictObject({
  displayName: participantNameSchema,
  /** The phone's language now; staff see it and later receipts use it. */
  locale: z.enum(UI_LOCALES),
  emoji: participantEmojiSchema.optional(),
});
export type JoinTableBody = z.input<typeof joinTableBodySchema>;

/** `PATCH /v1/public/sessions/{sid}/participants/me`: at least one field. */
export const updateMyParticipantBodySchema = z
  .strictObject({
    displayName: participantNameSchema.optional(),
    /** `null` takes the emoji off. */
    emoji: participantEmojiSchema.nullable().optional(),
    isReady: z.boolean().optional(),
    locale: z.enum(UI_LOCALES).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    error: 'Change at least one field',
  });
export type UpdateMyParticipantBody = z.input<typeof updateMyParticipantBodySchema>;

export const sessionParamsSchema = z.strictObject({ sid: z.uuid() });
export const sessionParticipantParamsSchema = z.strictObject({ sid: z.uuid(), pid: z.uuid() });

/** A person at the table, as the table and the staff see them (API §6). */
export const participantViewSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  color: z.string(),
  emoji: z.string().nullable(),
  role: z.enum(PARTICIPANT_ROLES),
  status: z.enum(PARTICIPANT_STATUSES),
  isReady: z.boolean(),
  /** A staff-added guest takes the restaurant's default, which can be a menu-only language. */
  locale: z.enum(LOCALES),
  joinedAt: z.iso.datetime(),
  /** A guest without a phone, created by staff (GROUP_ORDERING E16). */
  addedByStaff: z.boolean(),
});
export type ParticipantView = z.infer<typeof participantViewSchema>;

/** The session's own fields (API §6 `session`). */
export const sessionViewSchema = z.object({
  id: z.uuid(),
  status: z.enum(SESSION_STATUSES),
  /** Bumped by every change; listeners re-read on a gap (GROUP_ORDERING §9). */
  version: z.int().min(1),
  isLocked: z.boolean(),
  hostParticipantId: z.uuid().nullable(),
  orderingMode: z.enum(ORDERING_MODES),
  /**
   * The restaurant's group ordering when the session opened (P4-T08.c, ADR-067). Off: each phone
   * orders on its own: no host, lock, ready or sharing, and a phone sees only its own lines.
   */
  groupOrdering: z.boolean(),
  openedAt: z.iso.datetime(),
});
export type SessionView = z.infer<typeof sessionViewSchema>;

/**
 * Answer of the join and of `GET …/participants/me`: the session, this phone's person and its
 * token. `participant.status` says where the phone stands: `active` (in), `pending_approval`
 * (waiting for the table's yes), `removed` (turned away or removed).
 */
export const joinTableResultSchema = z.object({
  session: sessionViewSchema,
  participant: participantViewSchema,
  /** For the live channel's handshake; the same token is in the `rm_pt` cookie. */
  token: z.string(),
  /** When a waiting request is turned away if nobody answers it; null otherwise. */
  pendingUntil: z.iso.datetime().nullable(),
});
export type JoinTableResult = z.infer<typeof joinTableResultSchema>;

/** Answer of the host's approve and deny: the session after it and the person decided on. */
export const sessionParticipantResultSchema = z.object({
  session: sessionViewSchema,
  participant: participantViewSchema,
});
export type SessionParticipantResult = z.infer<typeof sessionParticipantResultSchema>;

export const myParticipantSchema = joinTableResultSchema.omit({ token: true });
export type MyParticipant = z.infer<typeof myParticipantSchema>;

/**
 * The table's live session as anyone with its code sees it, before joining
 * (`GET /v1/public/tables/{qrToken}`): no names, only colours and initials (ADR-059).
 */
export const publicSessionSummarySchema = z.object({
  id: z.uuid(),
  status: z.enum(SESSION_STATUSES),
  isLocked: z.boolean(),
  /** People at the table now (waiting ones not counted). */
  participantCount: z.int().min(0),
  participants: z.array(z.object({ color: z.string(), initial: z.string() })),
});
export type PublicSessionSummary = z.infer<typeof publicSessionSummarySchema>;

/** Why a person left the session, in `participant.left` (GROUP_ORDERING §3.4). */
export const PARTICIPANT_EXIT_REASONS = ['left', 'removed', 'denied', 'timed_out'] as const;
export type ParticipantExitReason = (typeof PARTICIPANT_EXIT_REASONS)[number];

// ── The session's state (P4-T04, ADR-061; API §6) ───────────────────────────────────────────────

const localizedName = z.partialRecord(z.enum(LOCALES), z.string());

/** The session as `GET …/state` shows it: its own fields, the split and the locked rate. */
export const sessionStateSessionSchema = sessionViewSchema.extend({
  splitMode: z.enum(SPLIT_MODES),
  /** LBP per USD, locked when the bill is asked for (ADR-070); null until then. */
  lbpRateSnapshot: z.int().positive().nullable(),
});
export type SessionStateSession = z.infer<typeof sessionStateSessionSchema>;

/** A person at the table in the state: as everywhere, plus whether their phone is there now. */
export const sessionStateParticipantSchema = participantViewSchema.extend({
  /** Pinged in the last 60 s (ADR-060). A hint for the avatars, never a rule. */
  online: z.boolean(),
});
export type SessionStateParticipant = z.infer<typeof sessionStateParticipantSchema>;

/** Why a line needs a look before it is sent (GROUP_ORDERING E5, E6). */
export const SESSION_ITEM_FLAGS = ['unavailable', 'price_changed'] as const;
export type SessionItemFlag = (typeof SESSION_ITEM_FLAGS)[number];

/**
 * One line of the table's order, a draft or sent (API §6). Prices are the ones copied into the
 * line when it was added (integers, minor units); names are the dish's and options' as they were.
 */
export const sessionItemViewSchema = z.object({
  id: z.uuid(),
  participantId: z.uuid(),
  menuItemId: z.uuid(),
  variantId: z.uuid().nullable(),
  quantity: z.int().min(1).max(20),
  optionIds: z.array(z.uuid()),
  removedIngredientIds: z.array(z.uuid()),
  note: z.string().nullable(),
  unitPriceMinor: z.int().min(0),
  optionsPriceMinor: z.int(),
  lineTotalMinor: z.int().min(0),
  name: localizedName,
  /** The chosen size's name as it was when the line was added; null for a dish with no sizes. */
  variantName: localizedName.nullable(),
  optionsSnapshot: z.array(
    z.object({
      optionId: z.uuid(),
      groupId: z.uuid(),
      name: localizedName,
      priceDeltaMinor: z.int(),
    }),
  ),
  /** The ingredients left out ("no onions"), with their names as they were. */
  removedIngredients: z.array(z.object({ ingredientId: z.uuid(), name: localizedName })),
  status: z.enum(SESSION_ITEM_STATUSES),
  roundId: z.uuid().nullable(),
  /** Empty: the owner pays it all; otherwise the whole split, the owner among them. */
  shares: z.array(z.object({ participantId: z.uuid(), weight: z.int().min(1).max(20) })),
  flags: z.array(z.enum(SESSION_ITEM_FLAGS)),
  /**
   * The line's total before the server re-priced it at a send (GROUP_ORDERING E6, P4-T08.a), until
   * the person sends it again having seen the new price; null otherwise. Comes with the flag
   * `price_changed`.
   */
  priceChangedFromMinor: z.int().min(0).nullable(),
  /** Why staff did not accept this line (E7); null unless the line is `rejected`. */
  rejectionReason: z.string().nullable(),
  /** Why staff voided the line (GROUP_ORDERING §3.2, P4-T09.b); null unless it is `voided`. */
  voidedReason: z.string().nullable(),
});
export type SessionItemView = z.infer<typeof sessionItemViewSchema>;

/** A batch the table sent (GROUP_ORDERING §3.3). */
export const sessionRoundViewSchema = z.object({
  id: z.uuid(),
  number: z.int().min(1),
  status: z.enum(ROUND_STATUSES),
  submittedAt: z.iso.datetime(),
  /** Who sent it (P4-T08.c); null when staff sent it for the table. */
  submittedByParticipantId: z.uuid().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  rejectionReason: z.string().nullable(),
});
export type SessionRoundView = z.infer<typeof sessionRoundViewSchema>;

/** A call for staff from this table. */
export const sessionWaiterCallViewSchema = z.object({
  id: z.uuid(),
  type: z.enum(WAITER_CALL_TYPES),
  status: z.enum(WAITER_CALL_STATUSES),
  /**
   * Who called (P4-T11, ADR-065), so a phone shows "On the way" on its own calls; null for a
   * call made for the table by a phone that is not one of its people (a locked table).
   */
  participantId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  /** When staff said they are on the way; null until then. */
  acknowledgedAt: z.iso.datetime().nullable(),
});
export type SessionWaiterCallView = z.infer<typeof sessionWaiterCallViewSchema>;

/**
 * The bill's totals (P5-T02.a, ADR-070), in the base currency: the table's, or only this phone's
 * own part at a table where each phone orders on its own (ADR-067).
 */
export const sessionBillSummarySchema = z.object({
  totalMinor: z.int(),
  paidMinor: z.int(),
  dueMinor: z.int(),
  currency: z.string(),
});
export type SessionBillSummary = z.infer<typeof sessionBillSummarySchema>;

/**
 * `GET /v1/public/sessions/{sid}/state` (API §6): everything a phone at the table shows, read at
 * one version. People turned away or removed are not in it; people who left are, since what they
 * ordered stays theirs. Items removed as drafts are not in it.
 */
export const sessionStateSchema = z.object({
  session: sessionStateSessionSchema,
  me: z.object({ participantId: z.uuid() }),
  participants: z.array(sessionStateParticipantSchema),
  items: z.array(sessionItemViewSchema),
  rounds: z.array(sessionRoundViewSchema),
  waiterCalls: z.array(sessionWaiterCallViewSchema),
  /** Null while nothing is on the bill. */
  billSummary: sessionBillSummarySchema.nullable(),
});
export type SessionState = z.infer<typeof sessionStateSchema>;
