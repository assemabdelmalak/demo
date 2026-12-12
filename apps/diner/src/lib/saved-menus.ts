/**
 * The menus a phone keeps for offline use (P3-T06, ADR-055). The service worker (`sw/sw.ts`) and
 * the offline page share these rules; they are pure, so they are unit tested here.
 *
 * A menu page, once it has loaded with a connection, asks the service worker to save it: the page
 * itself, its dish pages (so a dish opens in airplane mode), the category pages of a menu shown
 * one category at a time, and the footer's two notice pages. The worker keeps one copy per
 * address in its pages cache and an index of what belongs to which restaurant.
 *
 * Safety (ALLERGEN_SAFETY §4): only the current published version of a restaurant is kept. A newer
 * version replaces every saved page of the older one, an address the server no longer serves
 * (404 or 410) is dropped, and a saved page is always shown with the "saved menu" banner and the
 * "may be out of date" line in each allergen section (`injectSavedAt`).
 */

/** Cache names. The pages cache also holds the index, under `SAVED_MENUS_KEY`. */
export const PAGES_CACHE = 'radd-pages';
export const SHELL_CACHE = 'radd-shell';
export const IMAGES_CACHE = 'radd-images';
/** Each build's scripts, styles and fonts, kept for this build and the one before (ADR-055). */
export const STATIC_CACHE_PREFIX = 'radd-static-';

/** Where the index is kept in the pages cache: a same-origin address no route serves. */
export const SAVED_MENUS_KEY = '/__radd/saved-menus.json';
/** The page shown for an address with no saved copy and no connection. */
export const OFFLINE_PATH = '/offline';
/** Set on a saved page's response; copied to `<html data-saved-at>` when the page is shown. */
export const SAVED_AT_HEADER = 'x-radd-saved-at';

/** At most this many restaurants are kept; the one visited longest ago goes first. */
export const MAX_SAVED_RESTAURANTS = 3;
/** At most this many addresses per restaurant: a menu bigger than this saves its first ones. */
export const MAX_SAVED_URLS = 300;

/** A page asks the worker to save its menu. */
export const SAVE_MENU_MESSAGE = 'radd:save-menu';

export interface SaveMenuRequest {
  type: typeof SAVE_MENU_MESSAGE;
  restaurantId: string;
  /** The restaurant's name as the menu shows it, for the offline page's link. */
  name: string;
  /** The published menu version the page shows. */
  version: number;
  /** The menu's own address (`/r/…` or `/t/…`), which the offline page links to. */
  menuUrl: string;
  /** Every address to keep, the menu's own included. */
  urls: string[];
}

export interface SavedMenu {
  restaurantId: string;
  name: string;
  version: number;
  menuUrl: string;
  urls: string[];
  /** When this version was saved (ISO 8601). */
  savedAt: string;
}

/** The index, most recently visited restaurant first. */
export interface SavedMenus {
  menus: SavedMenu[];
}

export const NO_SAVED_MENUS: SavedMenus = { menus: [] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * Whether an address may be saved: a menu (`/r/…`, `/t/…`, a dish under `/r/…/d/…`) or one of the
 * footer's notice pages. Never the owner's preview (a draft, and its token is a credential), the
 * offline page itself, or anything outside the site. `path` is a path with an optional query.
 */
export function isSavablePath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  const pathname = path.split(/[?#]/, 1)[0] ?? '';
  if (pathname.split('/').some((part) => part === '..' || part === '.')) return false;
  if (pathname === '/privacy' || pathname === '/allergen-notice') return true;
  return /^\/t\/[^/]+$/.test(pathname) || /^\/r\/[^/]+(\/d\/[^/]+)?$/.test(pathname);
}

/** Whether a path is a menu itself (not a dish or a notice page). */
export function isMenuPath(path: string): boolean {
  return /^\/(r|t)\/[^/?#]+(\?|$)/.test(path);
}

/** The cache key of an address: its path and query, never its origin or `#`. */
export function pageKey(url: URL): string {
  return `${url.pathname}${url.search}`;
}

/**
 * The saved copies to try for an address, best first: the address itself, then for a menu or dish
 * with a query (`?q=`, a filter or `?c=` that was not saved) the same page without it: the menu
 * as it was saved, unsearched. (With JavaScript, search and filters never change the address.)
 */
export function savedCopyKeys(url: URL): string[] {
  const keys = [pageKey(url)];
  if (url.search !== '' && isSavablePath(url.pathname)) keys.push(url.pathname);
  return keys;
}

/** Reads a message from a page; anything else (or anything malformed) is ignored. */
export function parseSaveRequest(data: unknown): SaveMenuRequest | null {
  if (typeof data !== 'object' || data === null) return null;
  const value = data as Record<string, unknown>;
  if (value.type !== SAVE_MENU_MESSAGE) return null;
  const { restaurantId, name, version, menuUrl, urls } = value;
  if (typeof restaurantId !== 'string' || !UUID.test(restaurantId)) return null;
  if (typeof name !== 'string' || name.length > 200) return null;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null;
  if (typeof menuUrl !== 'string' || !isSavablePath(menuUrl) || !isMenuPath(menuUrl)) return null;
  if (!Array.isArray(urls)) return null;
  const kept = [
    ...new Set([menuUrl, ...urls.filter((url): url is string => typeof url === 'string')]),
  ].filter(isSavablePath);
  return {
    type: SAVE_MENU_MESSAGE,
    restaurantId: restaurantId.toLowerCase(),
    name,
    version,
    menuUrl,
    urls: kept.slice(0, MAX_SAVED_URLS),
  };
}

/** Reads the stored index; a missing or damaged one counts as empty. */
export function parseSavedMenus(text: string | null): SavedMenus {
  if (text === null) return NO_SAVED_MENUS;
  try {
    const data = JSON.parse(text) as unknown;
    if (typeof data !== 'object' || data === null || !('menus' in data)) return NO_SAVED_MENUS;
    const { menus } = data;
    if (!Array.isArray(menus)) return NO_SAVED_MENUS;
    return {
      menus: menus.flatMap((menu: unknown) => {
        if (typeof menu !== 'object' || menu === null) return [];
        const request = parseSaveRequest({ ...menu, type: SAVE_MENU_MESSAGE });
        const savedAt = 'savedAt' in menu ? menu.savedAt : null;
        if (!request || typeof savedAt !== 'string' || !ISO_INSTANT.test(savedAt)) return [];
        const { type: _type, ...saved } = request;
        return [{ ...saved, savedAt }];
      }),
    };
  } catch {
    return NO_SAVED_MENUS;
  }
}

export interface SavePlan {
  /** The index to store once the pages are fetched. */
  index: SavedMenus;
  /** Addresses to delete: the older version's pages no longer listed, and evicted restaurants'. */
  remove: string[];
  /** Addresses to fetch and save. */
  fetch: string[];
}

/** Addresses that some saved restaurant still lists. */
function listed(menus: readonly SavedMenu[]): Set<string> {
  return new Set(menus.flatMap((menu) => menu.urls));
}

/**
 * What saving a menu does. A new version (or a restaurant not saved before) fetches every
 * address again; the same version fetches only what is missing from the cache (`cached`). The
 * restaurant moves to the front; past `MAX_SAVED_RESTAURANTS` the oldest is dropped. An address
 * is deleted only when no restaurant kept lists it (the notice pages are shared).
 */
export function planSave(
  index: SavedMenus,
  request: SaveMenuRequest,
  now: string,
  cached: ReadonlySet<string>,
): SavePlan {
  const previous = index.menus.find((menu) => menu.restaurantId === request.restaurantId);
  const newVersion = previous?.version !== request.version;
  const saved: SavedMenu = {
    restaurantId: request.restaurantId,
    name: request.name,
    version: request.version,
    menuUrl: request.menuUrl,
    urls: request.urls,
    savedAt: previous && !newVersion ? previous.savedAt : now,
  };
  const ordered = [saved, ...index.menus.filter((menu) => menu !== previous)];
  const kept = ordered.slice(0, MAX_SAVED_RESTAURANTS);
  const evicted = ordered.slice(MAX_SAVED_RESTAURANTS);
  const keep = listed(kept);
  const candidates = new Set([...(previous?.urls ?? []), ...listed(evicted)]);
  return {
    index: { menus: kept },
    remove: [...candidates].filter((url) => !keep.has(url)),
    fetch: newVersion ? request.urls : request.urls.filter((url) => !cached.has(url)),
  };
}

/**
 * The server no longer serves an address (404 or 410). A menu's own address drops the whole
 * restaurant (it is no longer live, or the table code was retired); any other address is dropped
 * from the lists. Returns the new index and the addresses to delete.
 */
export function forgetUrl(index: SavedMenus, url: string): { index: SavedMenus; remove: string[] } {
  const gone = index.menus.filter((menu) => menu.menuUrl === url);
  const menus = index.menus
    .filter((menu) => menu.menuUrl !== url)
    .map((menu) => ({ ...menu, urls: menu.urls.filter((saved) => saved !== url) }));
  const keep = listed(menus);
  const remove = new Set([url, ...listed(gone)]);
  return { index: { menus }, remove: [...remove].filter((saved) => !keep.has(saved)) };
}

/** Whether a stored saved-at value may be written into a page. */
export function isSavedAt(value: string | null): value is string {
  return value !== null && ISO_INSTANT.test(value);
}

/**
 * A saved page as it is shown: `<html>` carries `data-saved-at`, which shows the offline banner
 * and the "may be out of date" line in every allergen section (CSS in `globals.css`), before any
 * script runs. Only a well-formed instant is written. A page with no `<html>` tag is left as it is.
 */
export function injectSavedAt(html: string, savedAt: string): string {
  if (!isSavedAt(savedAt)) return html;
  return html.replace(/<html(?=[\s>])/i, `<html data-saved-at="${savedAt}"`);
}

/**
 * The offline page served in place of an address (`/r/…` with no saved copy): the address goes on
 * its `<html data-requested>`, so "Try again" goes back there rather than to `/offline`. Only a
 * same-origin path is written (one slash, not followed by another or a backslash), at most 2,000 characters, with the
 * characters that could leave the attribute escaped.
 */
export function injectRequested(html: string, path: string): string {
  if (!isRequestedPath(path)) return html;
  const escaped = path
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return html.replace(/<html(?=[\s>])/i, `<html data-requested="${escaped}"`);
}

/** A path on this site that "Try again" may go to. */
export function isRequestedPath(path: string | null | undefined): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 2_000 &&
    /^\/(?![/\\])/.test(path) &&
    !hasControlOrSpace(path)
  );
}

function hasControlOrSpace(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}
