import { z } from 'zod';

import { type SessionItemStatus } from '../enums.js';
import { menuSnapshotSchema } from '../menu/snapshot.js';
import {
  participantNameSchema,
  participantViewSchema,
  sessionItemViewSchema,
  sessionRoundViewSchema,
  sessionStateSessionSchema,
  sessionViewSchema,
} from '../sessions.js';
import { addSessionItemBodySchema } from './items.js';

/**
 * A table's detail for staff (P4-T09.b, ADR-064; GROUP_ORDERING §5, §6, §12, E14, E16): one
 * column per person with their lines, and what staff do there: add a dish for anyone (a guest
 * without a phone too), move a line to someone else, set who shares it, void it with a reason,
 * and move the whole table to a free one. The rules are pure, so the API and the screen agree.
 */

/** The longest reason for a voided line, in characters (like a refused line's reason). */
export const MAX_VOID_REASON_LENGTH = 140;

/** `GET /v1/restaurants/{rid}/sessions/{sid}`: the table's session as staff see it. */
export const staffTableDetailSchema = z.object({
  /** When the server read it, so the screen's timers start from the server's clock. */
  at: z.iso.datetime(),
  table: z.object({ id: z.uuid(), label: z.string() }),
  session: sessionStateSessionSchema.extend({
    billRequestedAt: z.iso.datetime().nullable(),
  }),
  /** Everyone who is or was at the table, in join order; people turned away are left out. */
  participants: z.array(participantViewSchema),
  /**
   * Where each phone orders on its own (ADR-067), who asked for their own bill: they order no more
   * until staff let them, while the table stays open for the others (ADR-070). Empty for a group.
   */
  billAskedIds: z.array(z.uuid()),
  /** Every line but drafts taken off the order, in the order they were added. */
  items: z.array(sessionItemViewSchema),
  rounds: z.array(sessionRoundViewSchema),
  /** Active tables of the restaurant with no live session: where the table can move. */
  freeTables: z.array(z.object({ id: z.uuid(), label: z.string() })),
});
export type StaffTableDetail = z.infer<typeof staffTableDetailSchema>;

export const staffSessionParamsSchema = z.strictObject({ rid: z.uuid(), sid: z.uuid() });

/** `POST …/sessions/{sid}/items`: a dish for someone at the table, added by staff. */
export const staffAddItemBodySchema = addSessionItemBodySchema.extend({
  participantId: z.uuid(),
});
export type StaffAddItemBody = z.input<typeof staffAddItemBodySchema>;

/**
 * What a staff add answers: the line, the round it went in (accepted at once: staff are the ones
 * who approve) and the session's version after it.
 */
export const staffAddItemResultSchema = z.object({
  session: sessionViewSchema,
  round: sessionRoundViewSchema,
  item: sessionItemViewSchema,
});
export type StaffAddItemResult = z.infer<typeof staffAddItemResultSchema>;

/** `POST …/sessions/{sid}/guests`: a person without a phone ("Teta", GROUP_ORDERING E16). */
export const staffAddGuestBodySchema = z.strictObject({ displayName: participantNameSchema });
export type StaffAddGuestBody = z.input<typeof staffAddGuestBodySchema>;

/** `POST …/session-items/{id}/void`: why the line comes off the bill. */
export const voidItemBodySchema = z.strictObject({
  reason: z.string().trim().min(1).max(MAX_VOID_REASON_LENGTH),
});
export type VoidItemBody = z.input<typeof voidItemBodySchema>;

/** `POST …/sessions/{sid}/transfer`: the free table the whole party moves to (E14). */
export const transferSessionBodySchema = z.strictObject({ tableId: z.uuid() });
export type TransferSessionBody = z.input<typeof transferSessionBodySchema>;

export const transferSessionResultSchema = z.object({
  session: sessionViewSchema,
  table: z.object({ id: z.uuid(), label: z.string() }),
});
export type TransferSessionResult = z.infer<typeof transferSessionResultSchema>;

/** `GET /v1/restaurants/{rid}/live/menu`: what staff can add now. */
export const staffMenuSchema = z.object({
  /** The current published menu; null when nothing was published yet. */
  menu: menuSnapshotSchema.nullable(),
  /** Dishes and options switched off (86) right now. */
  unavailable: z.object({ itemIds: z.array(z.uuid()), optionIds: z.array(z.uuid()) }),
});
export type StaffMenu = z.infer<typeof staffMenuSchema>;

// ── The rules ─────────────────────────────────────────────────────────────────────────────────

/** Lines that are on the table's order: neither taken off, turned down nor voided. */
const LIVE_LINE: ReadonlySet<SessionItemStatus> = new Set([
  'draft',
  'pending_approval',
  'accepted',
  'preparing',
  'ready',
  'served',
]);

/** Whether staff can still move the line or change who shares it (before payment, Phase 5). */
export function staffCanReassign(status: SessionItemStatus): boolean {
  return LIVE_LINE.has(status);
}

/** What voiding a line in this state takes, or null when it cannot be voided (GO §3.2, §6). */
export type VoidPermission = 'item.void.before_preparing' | 'item.void.any';

/**
 * A line the restaurant took on can be voided with a reason: a waiter before the kitchen starts
 * it (`accepted`), a manager at any time after (`preparing`, `ready`, `served`). A line still
 * waiting for staff is decided on the floor instead, and a draft is its owner's to remove.
 */
export function voidPermission(status: SessionItemStatus): VoidPermission | null {
  if (status === 'accepted') return 'item.void.before_preparing';
  if (status === 'preparing' || status === 'ready' || status === 'served') return 'item.void.any';
  return null;
}
