import { z } from 'zod';

import { type OrderingMode } from '../enums.js';
import { type LocalizedText } from '../localized-text.js';
import { sessionItemViewSchema, sessionRoundViewSchema, sessionViewSchema } from '../sessions.js';

/**
 * Sending a round (P4-T08.a, ADR-063; GROUP_ORDERING §5.3): a person sends their own drafts, or
 * the host sends the drafts of everyone who said they are ready. The rules here are pure, so the
 * API and the phone read them the same way; the API runs them under the session's row lock.
 */

/** `mine`: only the sender's own drafts. `all_ready`: every ready person's drafts (host only). */
export const ROUND_SEND_MODES = ['mine', 'all_ready'] as const;
export type RoundSendMode = (typeof ROUND_SEND_MODES)[number];

/** One send per person in this many seconds (API §8). */
export const ROUND_SEND_INTERVAL_SECONDS = 10;

/** `POST /v1/public/sessions/{sid}/rounds`. */
export const sendRoundBodySchema = z.strictObject({
  mode: z.enum(ROUND_SEND_MODES),
  /**
   * The sender saw the new prices of the lines the server re-priced (GROUP_ORDERING E6) and sends
   * them at those prices. Without it, a send with a re-priced line answers `409 PRICE_CHANGED`.
   */
  confirmPriceChanges: z.boolean().default(false),
});
export type SendRoundBody = z.input<typeof sendRoundBodySchema>;

/** What a send answers: the round, its lines as they are now, and the session's version. */
export const sendRoundResultSchema = z.object({
  session: sessionViewSchema,
  round: sessionRoundViewSchema,
  items: z.array(sessionItemViewSchema),
});
export type SendRoundResult = z.infer<typeof sendRoundResultSchema>;

/**
 * One line whose price is not the one the person saw, in `409 PRICE_CHANGED`'s `changes`: line
 * totals in minor units before and after, and the dish's name to say which.
 */
export const roundPriceChangeSchema = z.object({
  itemId: z.uuid(),
  participantId: z.uuid(),
  name: z.record(z.string(), z.string()),
  fromMinor: z.int().min(0),
  toMinor: z.int().min(0),
});
export type RoundPriceChange = z.infer<typeof roundPriceChangeSchema>;

/**
 * The status a sent line and its round start in, by the session's ordering mode: staff approve
 * first (`diner_with_approval`), or it goes straight to the kitchen (`diner_direct`). Diners send
 * nothing in `staff_entry` or `browse_only` (staff send for them in P4-T13): null.
 */
export function sentStatus(mode: OrderingMode): 'pending_approval' | 'accepted' | null {
  switch (mode) {
    case 'diner_with_approval':
      return 'pending_approval';
    case 'diner_direct':
      return 'accepted';
    case 'staff_entry':
    case 'browse_only':
      return null;
  }
}

/** What the send reads of each person at the table. */
export interface RoundPerson {
  id: string;
  status: string;
  isReady: boolean;
}

/**
 * Whose drafts a send takes (GROUP_ORDERING §5.3): the sender's own for `mine`; for `all_ready`,
 * every active person who said they are ready, the sender included only if they did. Drafts of
 * someone who is not ready are never sent by someone else, and nobody who left, waits to join or
 * was removed is sent for.
 */
export function roundOwners(
  mode: RoundSendMode,
  senderId: string,
  people: readonly RoundPerson[],
): string[] {
  if (mode === 'mine') return [senderId];
  return people
    .filter((person) => person.status === 'active' && person.isReady)
    .map((person) => person.id);
}

/** A line's prices as it holds them, or as the menu gives them now. */
export interface LinePrice {
  unitPriceMinor: number;
  optionsPriceMinor: number;
  lineTotalMinor: number;
}

/** Whether a line's prices differ from the menu's now (any of the three). */
export function priceDiffers(held: LinePrice, now: LinePrice): boolean {
  return (
    held.unitPriceMinor !== now.unitPriceMinor ||
    held.optionsPriceMinor !== now.optionsPriceMinor ||
    held.lineTotalMinor !== now.lineTotalMinor
  );
}

/**
 * The total a re-priced line shows as "from": the price the person last saw. A line re-priced
 * twice before it is sent keeps its first "from", since the person never confirmed the second.
 */
export function priceChangedFrom(held: {
  lineTotalMinor: number;
  priceChangedFromMinor: number | null;
}): number {
  return held.priceChangedFromMinor ?? held.lineTotalMinor;
}

/** A line as `409 PRICE_CHANGED` names it. */
export function priceChange(
  line: {
    id: string;
    participantId: string;
    name: LocalizedText;
    lineTotalMinor: number;
    priceChangedFromMinor: number | null;
  },
  toMinor: number,
): RoundPriceChange {
  return {
    itemId: line.id,
    participantId: line.participantId,
    name: { ...line.name },
    fromMinor: priceChangedFrom(line),
    toMinor,
  };
}
