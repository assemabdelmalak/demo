import {
  type ItemShareInput,
  MAX_SHARE_WEIGHT,
  partOfLine,
  type SessionItemView,
  type SessionState,
  shareFraction,
} from '@radd/shared';

/**
 * The "Share with…" sheet's choices (P4-T06, GROUP_ORDERING §5.2) as pure functions, so the
 * sheet stays small and the rules are tested without a browser. The owner is always in and cannot
 * be taken out; equal portions give everyone weight 1; custom portions keep a weight from 1 to 20
 * for each person chosen.
 */

export interface ShareChoice {
  /** The line's owner, always among the chosen. */
  ownerId: string;
  /** Who shares it, in the order the table lists them, with their weight. */
  chosen: Record<string, number>;
  custom: boolean;
}

/**
 * Where the sheet starts: the line's split as it is, or the owner alone. With `present` (the
 * people at the table now), someone who left is not kept: the sheet cannot show them, and the
 * server takes no split that names them (`SHARE_TARGET_INVALID`).
 */
export function initialChoice(
  item: Pick<SessionItemView, 'participantId' | 'shares'>,
  present?: ReadonlySet<string>,
): ShareChoice {
  const shares = item.shares.filter(
    (share) =>
      share.participantId === item.participantId || !present || present.has(share.participantId),
  );
  if (shares.length <= 1) {
    return { ownerId: item.participantId, chosen: { [item.participantId]: 1 }, custom: false };
  }
  const chosen: Record<string, number> = {};
  for (const share of shares) chosen[share.participantId] = share.weight;
  const custom = new Set(shares.map((share) => share.weight)).size > 1;
  return { ownerId: item.participantId, chosen, custom };
}

export function isChosen(choice: ShareChoice, participantId: string): boolean {
  return Object.hasOwn(choice.chosen, participantId);
}

/** Ticks or unticks someone; the owner stays in. */
export function toggle(choice: ShareChoice, participantId: string): ShareChoice {
  if (participantId === choice.ownerId) return choice;
  const chosen = isChosen(choice, participantId)
    ? Object.fromEntries(Object.entries(choice.chosen).filter(([id]) => id !== participantId))
    : { ...choice.chosen, [participantId]: 1 };
  return { ...choice, chosen };
}

/** A chosen person's portions, kept within 1 to 20. */
export function setWeight(choice: ShareChoice, participantId: string, weight: number): ShareChoice {
  if (!isChosen(choice, participantId)) return choice;
  const clamped = Math.min(MAX_SHARE_WEIGHT, Math.max(1, Math.round(weight)));
  return { ...choice, chosen: { ...choice.chosen, [participantId]: clamped } };
}

export function setCustom(choice: ShareChoice, custom: boolean): ShareChoice {
  return { ...choice, custom };
}

/** Each chosen person's weight as it will be sent: 1 each unless the portions are custom. */
function weights(choice: ShareChoice): ItemShareInput[] {
  return Object.entries(choice.chosen).map(([participantId, weight]) => ({
    participantId,
    weight: choice.custom ? weight : 1,
  }));
}

/** The body of `PUT …/shares`: empty when the owner is alone (the line is not shared). */
export function sharesToSend(choice: ShareChoice): ItemShareInput[] {
  const all = weights(choice);
  return all.length <= 1 ? [] : all;
}

/** Each chosen person's part as the sheet previews it ("⅓"); the owner alone has the whole. */
export function previewParts(choice: ShareChoice): Record<string, string> {
  const all = weights(choice);
  const total = all.reduce((sum, share) => sum + share.weight, 0);
  const parts: Record<string, string> = {};
  for (const share of all) parts[share.participantId] = shareFraction(share.weight, total).text;
  return parts;
}

/** Someone's part of a line as text ("⅓"), or null when it is not theirs at all. */
export function partText(
  item: Pick<SessionItemView, 'participantId' | 'shares'>,
  participantId: string,
): string | null {
  return partOfLine(item, participantId)?.text ?? null;
}

/** Other people's drafts that this phone's person shares, for "Shared with you". */
export function sharedWithMe(state: Pick<SessionState, 'me' | 'items'> | null): SessionItemView[] {
  if (!state) return [];
  const me = state.me.participantId;
  return state.items.filter(
    (item) =>
      item.status === 'draft' &&
      item.participantId !== me &&
      item.shares.some((share) => share.participantId === me),
  );
}

/**
 * Why a split was not saved, as the sheet says it: someone chosen left the table, the line was
 * sent or is gone, the phone is no longer at the table, too many changes, or anything else.
 */
export type ShareProblem =
  | 'SHARE_TARGET_INVALID'
  | 'ITEM_NOT_DRAFT'
  | 'SESSION_NOT_OPEN'
  | 'NOT_AT_TABLE'
  | 'RATE_LIMITED'
  | 'FAILED';

export function shareProblem(status: number, code: string | null): ShareProblem {
  if (code === 'SHARE_TARGET_INVALID' || code === 'SESSION_NOT_OPEN' || code === 'ITEM_NOT_DRAFT')
    return code;
  if (code === 'NOT_ITEM_OWNER' || status === 404) return 'ITEM_NOT_DRAFT';
  if (status === 401 || status === 403 || status === 410) return 'NOT_AT_TABLE';
  if (status === 429) return 'RATE_LIMITED';
  return 'FAILED';
}
