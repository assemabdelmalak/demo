/**
 * Which clicks leave the page (P2-T04.b): the "unsaved changes" guard asks first for these.
 * Pure, so it is unit-tested without a browser.
 */

interface ClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
}

/**
 * The console path a click would open, or null when the click stays on this page or is not a
 * plain navigation: a modified click (a new tab keeps this one), a link to another site or a
 * download (the browser asks then, through `beforeunload`), a link to a place on this page (the
 * skip link).
 */
export function leaveTarget(event: ClickLike, currentHref: string): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  const anchor = target?.closest?.('a[href]') as
    { href: string; target: string; hasAttribute: (name: string) => boolean } | null | undefined;
  if (!anchor) return null;
  if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return null;
  const current = new URL(currentHref);
  const next = new URL(anchor.href, current);
  if (next.origin !== current.origin) return null;
  if (next.pathname === current.pathname && next.search === current.search) return null;
  return `${next.pathname}${next.search}${next.hash}`;
}
