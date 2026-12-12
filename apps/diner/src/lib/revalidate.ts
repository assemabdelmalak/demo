import { createHash, timingSafeEqual } from 'node:crypto';

import { menuRevalidateBodySchema } from '@radd/shared';

/**
 * `POST /api/revalidate` (ADR-049, security review of Phase 2 L7): the API calls it after a
 * publish with the shared secret and the restaurant's cache tags, and the diner drops what it
 * kept for them. Kept apart from the route so the checks are tested without Next.
 */

export const REVALIDATE_SECRET_HEADER = 'x-revalidate-secret';

/**
 * Whether `given` is the secret. Both sides are hashed first, so the comparison takes the same
 * time whatever their lengths, and an empty or missing secret on either side never matches.
 */
export function secretMatches(given: string | null, expected: string): boolean {
  if (!given || !expected) return false;
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export type RevalidateOutcome =
  { status: 200; tags: string[] } | { status: 401 | 400 | 415; tags?: never };

/** Checks the secret before reading the body, then hands each tag to `revalidate`. */
export async function handleRevalidate(
  request: Request,
  secret: string,
  revalidate: (tag: string) => void,
): Promise<RevalidateOutcome> {
  if (!secretMatches(request.headers.get(REVALIDATE_SECRET_HEADER), secret)) {
    return { status: 401 };
  }
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) return { status: 415 };
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { status: 400 };
  }
  const parsed = menuRevalidateBodySchema.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const tags = [...new Set(parsed.data.tags)];
  for (const tag of tags) revalidate(tag);
  return { status: 200, tags };
}
