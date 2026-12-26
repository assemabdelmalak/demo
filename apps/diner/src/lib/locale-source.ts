/**
 * Which restaurant a page belongs to, read from its path, so the page's language can fall back to
 * the restaurant's default (ADR-009, ADR-050) before the page itself runs: next-intl resolves the
 * locale for the whole request, the root layout's `lang` and `dir` included. The proxy passes the
 * path in `PATH_HEADER`. Pure, for unit tests.
 */

/** Set by `proxy.ts` on every request, replacing anything a caller sent. */
export const PATH_HEADER = 'x-radd-path';

export type LocaleSource =
  | { kind: 'restaurant'; slug: string }
  | { kind: 'table'; qrToken: string }
  | { kind: 'preview'; token: string }
  | { kind: 'receipt'; token: string };

function segment(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * `/r/{slug}…`, `/t/{qrToken}…`, `/preview/{token}` and `/receipt/{token}`; any other path has no
 * restaurant.
 */
export function localeSourceOf(path: string | null | undefined): LocaleSource | null {
  if (!path) return null;
  const [, first, second] = path.split('/');
  const value = segment(second);
  if (!value) return null;
  if (first === 'r') return { kind: 'restaurant', slug: value };
  if (first === 't') return { kind: 'table', qrToken: value };
  if (first === 'preview') return { kind: 'preview', token: value };
  if (first === 'receipt') return { kind: 'receipt', token: value };
  return null;
}
