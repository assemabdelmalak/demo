import { type components } from '@radd/api-client';

import { type Failure } from './auth-errors';

/**
 * The publish bar, dialog, versions list and preview links (P2-T08.b, ADR-041): what the screens
 * show for each answer of the API, kept pure so the rules are unit-tested without a browser.
 */

export type MenuDraftSummary = components['schemas']['MenuDraftSummaryDto'];
export type MenuVersion = components['schemas']['MenuVersionListDto']['items'][number];
export type MenuDiff = MenuDraftSummary['draft']['diff'];
export type MenuStats = MenuDraftSummary['draft']['stats'];
export type PreviewLink = components['schemas']['MenuPreviewLinkListDto']['items'][number];
export type CreatedPreview = components['schemas']['MenuPreviewCreatedDto'];
export type PublishResult = components['schemas']['PublishMenuResultDto'];

/** What the bar says about the menu diners see. */
export type BarState =
  /** Nothing published yet: diners see no menu. */
  | { kind: 'never' }
  /** The draft is what diners see; Publish is greyed out (the owner's decision, ADR-041). */
  | { kind: 'upToDate'; version: number }
  /** The draft differs from the published version. */
  | { kind: 'changes'; version: number };

export function barState(summary: MenuDraftSummary): BarState {
  if (summary.current === null) return { kind: 'never' };
  return summary.unpublishedChanges
    ? { kind: 'changes', version: summary.current.version }
    : { kind: 'upToDate', version: summary.current.version };
}

/**
 * Whether Publish can be pressed. Before the first publish there is always something to publish
 * (the API refuses an empty menu with its own message); after it, only a changed draft.
 */
export function canPublish(summary: MenuDraftSummary): boolean {
  return summary.current === null || summary.unpublishedChanges;
}

/** Whether the draft has no dish diners would see, which the API refuses (`409 MENU_EMPTY`). */
export function draftIsEmpty(summary: MenuDraftSummary): boolean {
  return summary.draft.stats.items === 0;
}

/** Whether the diff names anything at all; allergen and wording changes are not in it. */
export function diffIsEmpty(diff: MenuDiff): boolean {
  return (
    diff.layout === null &&
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.priceChanges.length === 0
  );
}

/**
 * The refusals of `POST …/menu/publish` that get their own words in the dialog. Anything else
 * goes through the shared failure messages.
 */
export type PublishRefusal = 'menuEmpty' | 'nothingToPublish';

export function publishRefusal(failure: Failure): PublishRefusal | null {
  if (failure.kind !== 'code' || failure.status !== 409) return null;
  if (failure.code === 'MENU_EMPTY') return 'menuEmpty';
  if (failure.code === 'NOTHING_TO_PUBLISH') return 'nothingToPublish';
  return null;
}

/** `409 PREVIEW_LIMIT`: twenty links are open, so one must be cancelled first. */
export function isPreviewLimit(failure: Failure): boolean {
  return failure.kind === 'code' && failure.status === 409 && failure.code === 'PREVIEW_LIMIT';
}

/**
 * The diner's preview page for a token. The token is the link's only credential: it goes in the
 * path the diner masks in its logs (`/preview/…`, ADR-019) and never in a query string.
 */
export function previewUrl(dinerPublicUrl: string, token: string): string {
  const base = dinerPublicUrl.replace(/\/+$/, '');
  return `${base}/preview/${encodeURIComponent(token)}`;
}

/** Writes that change what a publish would show, so the bar asks the API again afterwards. */
const NOT_MENU_WRITES = ['/menu/publish', '/menu/previews', '/exchange-rate'];

/**
 * Whether a finished request changed this restaurant's draft: a successful write under
 * `/v1/restaurants/{rid}/` (or a modifier option's, which lives under the same prefix), except the
 * publish itself, preview links and the exchange rate, which reaches diners without a publish.
 */
export function changesDraft(method: string, url: string, restaurantId: string): boolean {
  if (method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD') return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  const prefix = `/v1/restaurants/${restaurantId}/`;
  if (!path.startsWith(prefix)) return false;
  return !NOT_MENU_WRITES.some((rest) => path.startsWith(`${prefix}${rest.slice(1)}`));
}

/** A member's name for "published by" and "made by", or null when they have left. */
export function memberName(
  members: readonly { userId: string; name: string; displayName: string | null }[],
  userId: string,
): string | null {
  const member = members.find((entry) => entry.userId === userId);
  if (!member) return null;
  return member.displayName?.trim() || member.name.trim() || null;
}
