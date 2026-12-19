import { z } from 'zod';

/**
 * Sharing a draft line (P4-T06, ADR-062; GROUP_ORDERING §5.2): "hummus for three, ⅓ each". The
 * line's owner picks who shares it and, with "custom portions", whole weights from 1 to 20 (Rami 2,
 * Nour 1 → ⅔ and ⅓). The owner is always one of the sharers; an empty list means the owner pays it
 * all. What each person's part costs is the bill's job (Phase 5); here a part is only a fraction.
 */

/** The largest weight a sharer can have ("custom portions"). */
export const MAX_SHARE_WEIGHT = 20;

/** At most as many sharers as people at a table (`SESSION_FULL`, ADR-059). */
export const MAX_SHARERS = 20;

export interface ItemShareInput {
  participantId: string;
  weight: number;
}

const shareSchema = z.strictObject({
  participantId: z.uuid(),
  weight: z.int().min(1).max(MAX_SHARE_WEIGHT),
});

/** `PUT /v1/public/sessions/{sid}/items/{itemId}/shares`: the whole split; empty unshares. */
export const setItemSharesBodySchema = z.strictObject({
  shares: z
    .array(shareSchema)
    .max(MAX_SHARERS)
    .refine(
      (shares) => new Set(shares.map((share) => share.participantId)).size === shares.length,
      {
        error: 'Name each person once',
      },
    ),
});
export type SetItemSharesBody = z.input<typeof setItemSharesBodySchema>;

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** Why a split cannot be kept as it is. */
export type ShareProblem = 'SHARE_OWNER_REQUIRED';

export type NormalizedShares =
  { ok: true; shares: ItemShareInput[] } | { ok: false; code: ShareProblem };

/**
 * The split as it is stored: the owner must be in it; a split of the owner alone is no split
 * (empty); weights are divided by their common factor (2 and 2 is the same as 1 and 1), so the same
 * portions are always stored the same way and a save that changes nothing is seen as such; sharers
 * in the order of their IDs.
 */
export function normalizeShares(
  ownerId: string,
  shares: readonly ItemShareInput[],
): NormalizedShares {
  if (shares.length === 0) return { ok: true, shares: [] };
  if (!shares.some((share) => share.participantId === ownerId)) {
    return { ok: false, code: 'SHARE_OWNER_REQUIRED' };
  }
  if (shares.length === 1) return { ok: true, shares: [] };
  const common = shares.reduce((acc, share) => gcd(acc, share.weight), 0);
  return {
    ok: true,
    shares: shares
      .map((share) => ({ participantId: share.participantId, weight: share.weight / common }))
      .sort((a, b) =>
        a.participantId < b.participantId ? -1 : a.participantId > b.participantId ? 1 : 0,
      ),
  };
}

/** Whether two stored splits are the same (both normalised). */
export function sameShares(a: readonly ItemShareInput[], b: readonly ItemShareInput[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (share, index) =>
        share.participantId === b[index]?.participantId && share.weight === b[index].weight,
    )
  );
}

/** A part of a line, reduced: 2 of 6 is 1/3. */
export interface ShareFraction {
  numerator: number;
  denominator: number;
  /** "½", "⅓", "⅔", "¼", … where a single sign exists, else "2/7"; "1" for the whole line. */
  text: string;
}

/** The single signs for the parts a table shares most; others are written "n/d". */
const GLYPHS: Record<string, string> = {
  '1/2': '½',
  '1/3': '⅓',
  '2/3': '⅔',
  '1/4': '¼',
  '3/4': '¾',
  '1/5': '⅕',
  '2/5': '⅖',
  '3/5': '⅗',
  '4/5': '⅘',
  '1/6': '⅙',
  '5/6': '⅚',
  '1/8': '⅛',
  '3/8': '⅜',
  '5/8': '⅝',
  '7/8': '⅞',
};

/** `weight` out of `total` as a reduced fraction and its text (GROUP_ORDERING §5.2 "Display"). */
export function shareFraction(weight: number, total: number): ShareFraction {
  if (!Number.isInteger(weight) || !Number.isInteger(total) || weight < 1 || total < weight) {
    throw new RangeError(`no share of ${String(weight)} in ${String(total)}`);
  }
  const common = gcd(weight, total);
  const numerator = weight / common;
  const denominator = total / common;
  const key = `${String(numerator)}/${String(denominator)}`;
  const text = denominator === 1 ? String(numerator) : (GLYPHS[key] ?? key);
  return { numerator, denominator, text };
}

/**
 * One person's part of a line: their fraction when they share it, the whole line when they own it
 * and nobody shares it, nothing when it is not theirs at all.
 */
export function partOfLine(
  line: { participantId: string; shares: readonly ItemShareInput[] },
  participantId: string,
): ShareFraction | null {
  if (line.shares.length === 0) {
    return line.participantId === participantId
      ? { numerator: 1, denominator: 1, text: '1' }
      : null;
  }
  const mine = line.shares.find((share) => share.participantId === participantId);
  if (!mine) return null;
  const total = line.shares.reduce((sum, share) => sum + share.weight, 0);
  return shareFraction(mine.weight, total);
}
