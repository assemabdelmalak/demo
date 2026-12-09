/**
 * The diner's menu link up to the slug, without its scheme: `m.<domain>/r/` in production,
 * `localhost:3000/r/` locally (ARCHITECTURE §5, `/r/[slug]`). Owners see the whole link as they
 * type, so the slug reads as the end of a link Radd Menu makes for them, not a website they
 * need to have (ADR-047).
 */
export function menuLinkBase(dinerPublicUrl: string): string {
  const url = new URL(dinerPublicUrl);
  return `${url.host}${url.pathname.replace(/\/+$/, '')}/r/`;
}

/** The whole link for `slug`, with an ellipsis while the field is empty. */
export function menuLink(base: string, slug: string): string {
  return `${base}${slug.trim() === '' ? '…' : slug.trim()}`;
}
