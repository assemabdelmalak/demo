/**
 * A web address (slug) suggested from a restaurant's name, for "Create your restaurant". Latin
 * letters lose their accents (Café → cafe); anything else becomes a hyphen. A name with too few
 * Latin letters or digits (an Arabic name, say) suggests nothing, and the owner types one.
 */
const MIN_LENGTH = 3;
const MAX_LENGTH = 48;

export function suggestSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, MAX_LENGTH)
    .replace(/-+$/, '');
  return slug.length >= MIN_LENGTH ? slug : '';
}

/** What the API will store for a typed slug: trimmed and in lower case, as the schema does. */
export function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}
