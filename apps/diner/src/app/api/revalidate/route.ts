import { revalidateTag } from 'next/cache';

import { loadEnv } from '@radd/config/env';

import { handleRevalidate } from '@/lib/revalidate';

/**
 * The API's call after a publish (ARCHITECTURE §6.5, ADR-049): drops the cached menu of each
 * restaurant named. POST only (Next answers `405` to any other method); the secret is checked
 * before anything else and compared in constant time (security review of Phase 2, L7).
 */
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

export async function POST(request: Request): Promise<Response> {
  const { DINER_REVALIDATE_SECRET } = loadEnv('diner');
  const outcome = await handleRevalidate(request, DINER_REVALIDATE_SECRET, (tag) => {
    // Expire at once: the next visit reads the menu again rather than seeing the old copy first.
    revalidateTag(tag, { expire: 0 });
  });
  if (outcome.status !== 200) {
    return new Response(null, { status: outcome.status, headers: NO_STORE });
  }
  return Response.json({ revalidated: outcome.tags }, { headers: NO_STORE });
}
