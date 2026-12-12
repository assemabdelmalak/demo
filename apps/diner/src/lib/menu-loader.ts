import { type ApiClient } from '@radd/api-client';
import {
  type MenuSnapshot,
  menuCache,
  menuSnapshotSchema,
  type PublicRestaurant,
  type PublicAvailability,
  publicAvailabilitySchema,
  publicRestaurantSchema,
  type PublicTable,
  publicTableSchema,
} from '@radd/shared';

/**
 * How the diner finds and loads a published menu (ADR-049, P3-T01.b). Every function takes the
 * API client, so the pages pass the real one and the tests a fake `fetch`.
 */

/** The longest code or link the API accepts; anything longer never reaches it (ADR-049). */
const MAX_PARAM_LENGTH = 64;

export type ResolveResult<T> =
  | { kind: 'ok'; value: T }
  /** A printed code that leads nowhere, or a table switched off: one page for both (UX §6.8). */
  | { kind: 'qr-inactive' }
  /** The restaurant is not live, is suspended, or has nothing published. */
  | { kind: 'unavailable' };

export type SnapshotResult =
  | { kind: 'ok'; snapshot: MenuSnapshot }
  | { kind: 'unavailable' }
  /** Replaced twice while loading (two publishes at once): a "try again" page, never a loop. */
  | { kind: 'retry' };

function problemCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

/**
 * The table behind a printed code, its restaurant and the current menu version. Read fresh on
 * every visit, never kept by Next: the API keeps it 15 s in Valkey and a publish clears that at
 * once, while a copy here could not be cleared (it is looked up before the restaurant is known).
 */
export async function resolveTable(
  api: ApiClient,
  qrToken: string,
): Promise<ResolveResult<PublicTable>> {
  if (qrToken.length === 0 || qrToken.length > MAX_PARAM_LENGTH) return { kind: 'qr-inactive' };
  const { data, error, response } = await api.GET('/v1/public/tables/{qrToken}', {
    params: { path: { qrToken } },
    cache: 'no-store',
  });
  if (data) return { kind: 'ok', value: publicTableSchema.parse(data) };
  if (response.status === 410 && problemCode(error) === 'TABLE_INACTIVE') {
    return { kind: 'qr-inactive' };
  }
  if (response.status === 404) {
    return problemCode(error) === 'TABLE_NOT_FOUND'
      ? { kind: 'qr-inactive' }
      : { kind: 'unavailable' };
  }
  throw new Error(`The table could not be looked up (${String(response.status)})`);
}

/** A live restaurant by its own link; read fresh like the table (see `resolveTable`). */
export async function resolveRestaurant(
  api: ApiClient,
  slug: string,
): Promise<ResolveResult<PublicRestaurant>> {
  if (slug.length === 0 || slug.length > MAX_PARAM_LENGTH) return { kind: 'unavailable' };
  const { data, response } = await api.GET('/v1/public/restaurants/{slug}', {
    params: { path: { slug } },
    cache: 'no-store',
  });
  if (data) return { kind: 'ok', value: publicRestaurantSchema.parse(data) };
  if (response.status === 404) return { kind: 'unavailable' };
  throw new Error(`The restaurant could not be looked up (${String(response.status)})`);
}

type VersionAnswer =
  | { kind: 'ok'; snapshot: MenuSnapshot }
  | { kind: 'gone'; current: number | null }
  | { kind: 'unavailable' };

async function fetchVersion(
  api: ApiClient,
  restaurantId: string,
  version: number,
): Promise<VersionAnswer> {
  const { data, error, response } = await api.GET(
    '/v1/public/menus/{restaurantId}/versions/{version}',
    {
      params: { path: { restaurantId, version } },
      // A version never changes, so Next keeps it until a publish revalidates the restaurant's
      // tag (`/api/revalidate`). Next keeps only 200 answers, so a 410 or 404 is never kept.
      cache: 'force-cache',
      next: { tags: [menuCache.tag(restaurantId)] },
    },
  );
  if (data) return { kind: 'ok', snapshot: menuSnapshotSchema.parse(data) };
  if (response.status === 410) {
    // The problem's `current` names the version to fetch instead (the API's own field).
    const body: unknown = error;
    const current =
      typeof body === 'object' && body !== null && 'current' in body ? body.current : null;
    return { kind: 'gone', current: typeof current === 'number' ? current : null };
  }
  if (response.status === 404) return { kind: 'unavailable' };
  throw new Error(`The menu could not be read (${String(response.status)})`);
}

/**
 * The published menu at `version`. An older version is never shown as an error: its `410` names
 * the current one, which is fetched once instead (a lookup can hand out a version that a publish
 * replaced a moment later, ADR-049). A second `410` in a row asks the diner to try again.
 */
export async function loadSnapshot(
  api: ApiClient,
  restaurantId: string,
  version: number,
): Promise<SnapshotResult> {
  const first = await fetchVersion(api, restaurantId, version);
  if (first.kind !== 'gone') return first;
  if (first.current === null || first.current <= version) return { kind: 'retry' };
  const second = await fetchVersion(api, restaurantId, first.current);
  return second.kind === 'gone' ? { kind: 'retry' } : second;
}

/**
 * The live availability answer (ADR-042): the restaurant's rate (LBP per $1, ADR-037) for the
 * second price line (ADR-051), the dishes switched off and the categories and dishes outside their
 * hours (ADR-050). Read fresh like the lookups; the API keeps the answer for 10 s. Null when it
 * cannot be read: the menu then shows its base prices alone and every dish as available, rather
 * than failing, converting at a stale rate or guessing what is sold out. P3-T09 keeps it current
 * on the open page.
 */
export async function loadLiveAvailability(
  api: ApiClient,
  restaurantId: string,
): Promise<PublicAvailability | null> {
  try {
    const { data } = await api.GET('/v1/public/restaurants/{restaurantId}/availability', {
      params: { path: { restaurantId } },
      cache: 'no-store',
    });
    if (!data) return null;
    const parsed = publicAvailabilitySchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
