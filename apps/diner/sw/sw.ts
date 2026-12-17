/**
 * The diner's service worker (P3-T06, ADR-055): after one visit with a connection, the menu and
 * its dishes still open in airplane mode. Bundled into `public/sw.js` by `scripts/build-sw.mjs`
 * after `next build`; registered by `ServiceWorkerSetup` in production builds only.
 *
 * - **Menu pages** (`/r/…`, `/t/…`, dishes, the two notice pages): the network first, the saved
 *   copy after 3 s or when the network fails, the offline page when there is no copy. A saved
 *   copy is shown with `<html data-saved-at>`, which turns on the banner and the "may be out of
 *   date" allergen line (`injectSavedAt`). Pages are saved only when a menu page asks for it
 *   (`radd:save-menu`); a visit then keeps them current.
 * - **Page data for in-app navigation** (`RSC: 1`): the network only. Offline it answers 503, which
 *   makes Next load the address as a whole page, which this worker then serves from the saved copy.
 * - **Scripts, styles, fonts** (`/_next/static/…`): this build's files are cached at install;
 *   any file is served from the cache first. The previous build's files are kept as well, so a
 *   page saved before an update still has its scripts.
 * - **Photos** from the CDN: the cache first, 200 photos for 7 days at most.
 * - Everything else (the API, the live connection, previews, `/healthz`) is left to the browser.
 */
import { CacheableResponsePlugin, CacheFirst, ExpirationPlugin } from 'serwist';

import {
  forgetUrl,
  IMAGES_CACHE,
  injectRequested,
  injectSavedAt,
  isSavablePath,
  isSavedAt,
  OFFLINE_PATH,
  PAGES_CACHE,
  pageKey,
  parseSavedMenus,
  parseSaveRequest,
  planSave,
  SAVED_AT_HEADER,
  SAVED_MENUS_KEY,
  savedCopyKeys,
  type SavedMenus,
  type SaveMenuRequest,
  SHELL_CACHE,
  STATIC_CACHE_PREFIX,
} from '../src/lib/saved-menus';

declare const self: ServiceWorkerGlobalScope & {
  /** This build's files under `/_next/static/`, written in by `scripts/build-sw.mjs`. */
  __RADD_STATIC: string[];
  /** This build's ID (`.next/BUILD_ID`). */
  __RADD_BUILD: string;
};

const BUILD = self.__RADD_BUILD;
const STATIC_FILES = self.__RADD_STATIC;
const STATIC_CACHE = `${STATIC_CACHE_PREFIX}${BUILD}`;
/** The builds whose static files are kept, newest first, stored in the pages cache. */
const BUILDS_KEY = '/__radd/builds.json';
/** A menu page that takes longer than this is shown from its saved copy, if there is one. */
const NETWORK_TIMEOUT_MS = 3_000;
/** Pages fetched at once when saving a menu. */
const SAVE_CONCURRENCY = 2;

const images = new CacheFirst({
  cacheName: IMAGES_CACHE,
  // An <img> asks without CORS, and an opaque answer cannot be checked and counts as megabytes
  // against the phone's storage; the photo is asked for again with CORS (the CDN allows it).
  fetchOptions: { mode: 'cors', credentials: 'omit' },
  plugins: [
    new CacheableResponsePlugin({ statuses: [200] }),
    new ExpirationPlugin({
      maxEntries: 200,
      maxAgeSeconds: 7 * 24 * 60 * 60,
      purgeOnQuotaError: true,
    }),
  ],
});

// ---------------------------------------------------------------------------------------------
// Install and activate

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // From the browser's HTTP cache where it can: the files of the page being visited are there.
      await Promise.allSettled(
        STATIC_FILES.map(async (url) => {
          if (!(await cache.match(url))) await cache.add(url);
        }),
      );
      const shell = await caches.open(SHELL_CACHE);
      const offline = await fetch(OFFLINE_PATH, { cache: 'reload', credentials: 'same-origin' });
      if (offline.ok) await shell.put(OFFLINE_PATH, offline);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const pages = await caches.open(PAGES_CACHE);
      const stored = await pages.match(BUILDS_KEY);
      const before = stored ? ((await stored.json()) as unknown) : [];
      const builds = [
        BUILD,
        ...(Array.isArray(before) ? before.filter((b): b is string => typeof b === 'string') : []),
      ]
        .filter((build, at, all) => all.indexOf(build) === at)
        .slice(0, 2);
      await pages.put(BUILDS_KEY, Response.json(builds));
      const keep = new Set([
        PAGES_CACHE,
        SHELL_CACHE,
        IMAGES_CACHE,
        ...builds.map((build) => `${STATIC_CACHE_PREFIX}${build}`),
      ]);
      const names = await caches.keys();
      await Promise.all(names.filter((name) => !keep.has(name)).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

// ---------------------------------------------------------------------------------------------
// The index of saved menus. Saves run one at a time, so two pages never overwrite each other.

let queue: Promise<unknown> = Promise.resolve();
function serially<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function readIndex(pages: Cache): Promise<SavedMenus> {
  const stored = await pages.match(SAVED_MENUS_KEY);
  return parseSavedMenus(stored ? await stored.text() : null);
}

async function writeIndex(pages: Cache, index: SavedMenus): Promise<void> {
  await pages.put(SAVED_MENUS_KEY, Response.json(index));
}

/** A copy of an HTML answer with the time it was saved, for the pages cache. */
async function stamped(response: Response, savedAt: string): Promise<Response> {
  const headers = new Headers(response.headers);
  headers.set(SAVED_AT_HEADER, savedAt);
  return new Response(await response.blob(), { status: 200, headers });
}

const isHtml = (response: Response) =>
  (response.headers.get('content-type') ?? '').startsWith('text/html');

async function forget(path: string): Promise<void> {
  await serially(async () => {
    const pages = await caches.open(PAGES_CACHE);
    const { index, remove } = forgetUrl(await readIndex(pages), path);
    await Promise.all(remove.map((url) => pages.delete(url)));
    await writeIndex(pages, index);
  });
}

/** Fetches `urls` a few at a time; returns those the server no longer serves. */
async function savePages(pages: Cache, urls: readonly string[], savedAt: string) {
  const gone: string[] = [];
  let failed = 0;
  const pending = [...urls];
  const worker = async () => {
    for (let url = pending.shift(); url !== undefined; url = pending.shift()) {
      try {
        const response = await fetch(url, {
          credentials: 'same-origin',
          headers: { accept: 'text/html' },
        });
        if (response.status === 404 || response.status === 410) gone.push(url);
        else if (response.ok && isHtml(response))
          await pages.put(url, await stamped(response, savedAt));
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: SAVE_CONCURRENCY }, worker));
  return { gone, failed };
}

async function saveMenu(request: SaveMenuRequest) {
  return serially(async () => {
    const pages = await caches.open(PAGES_CACHE);
    const cached = new Set<string>();
    await Promise.all(
      request.urls.map(async (url) => {
        if (await pages.match(url)) cached.add(url);
      }),
    );
    const now = new Date().toISOString();
    const plan = planSave(await readIndex(pages), request, now, cached);
    await Promise.all(plan.remove.map((url) => pages.delete(url)));
    // Written first, so a page saved meanwhile is already listed (and kept current by visits).
    await writeIndex(pages, plan.index);
    const { gone, failed } = await savePages(pages, plan.fetch, now);
    let index = plan.index;
    for (const url of gone) {
      const forgotten = forgetUrl(index, url);
      index = forgotten.index;
      await Promise.all(forgotten.remove.map((removed) => pages.delete(removed)));
    }
    await writeIndex(pages, index);
    return { saved: plan.fetch.length - gone.length - failed, failed };
  });
}

self.addEventListener('message', (event) => {
  if (event.origin !== self.location.origin) return;
  const request = parseSaveRequest(event.data);
  if (!request) return;
  const port = event.ports[0];
  event.waitUntil(
    saveMenu(request).then(
      (result) => port?.postMessage({ type: 'radd:saved', ...result }),
      () => port?.postMessage({ type: 'radd:saved', saved: 0, failed: request.urls.length }),
    ),
  );
});

// ---------------------------------------------------------------------------------------------
// Pages

async function savedCopy(url: URL): Promise<Response | undefined> {
  const pages = await caches.open(PAGES_CACHE);
  for (const key of savedCopyKeys(url)) {
    const saved = await pages.match(key);
    if (!saved) continue;
    const savedAt = saved.headers.get(SAVED_AT_HEADER);
    const headers = new Headers(saved.headers);
    headers.delete('content-length');
    const html = await saved.text();
    return new Response(isSavedAt(savedAt) ? injectSavedAt(html, savedAt) : html, {
      status: 200,
      headers,
    });
  }
  return undefined;
}

/** The offline page, marked with the address it stands in for (for "Try again"). */
async function offlinePage(url?: URL): Promise<Response> {
  const page = await caches.match(OFFLINE_PATH, { cacheName: SHELL_CACHE });
  if (!page) return Response.error();
  if (!url || url.pathname === OFFLINE_PATH) return page;
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  return new Response(injectRequested(await page.text(), pageKey(url)), { status: 200, headers });
}

/** After a menu page came from the network: keep its saved copy current, or drop it if gone. */
async function afterNetwork(url: URL, response: Response): Promise<void> {
  const key = pageKey(url);
  if (response.status === 404 || response.status === 410) {
    await forget(key);
    return;
  }
  if (!response.ok || !isHtml(response)) return;
  const pages = await caches.open(PAGES_CACHE);
  const index = await readIndex(pages);
  if (!index.menus.some((menu) => menu.urls.includes(key))) return;
  await pages.put(key, await stamped(response, new Date().toISOString()));
}

async function navigation(event: FetchEvent, url: URL): Promise<Response> {
  const network = fetch(event.request);
  if (!isSavablePath(pageKey(url))) return network.catch(() => offlinePage(url));

  const settled = network.then(
    (response) => {
      event.waitUntil(afterNetwork(url, response.clone()).catch(() => undefined));
      return response;
    },
    () => null,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      resolve('timeout');
    }, NETWORK_TIMEOUT_MS);
  });
  const first = await Promise.race([settled, timeout]);
  clearTimeout(timer);
  if (first instanceof Response) return first;

  const saved = await savedCopy(url);
  if (saved) {
    // Slow rather than offline: the answer still arrives and refreshes the saved copy.
    if (first === 'timeout') event.waitUntil(settled);
    return saved;
  }
  if (first === 'timeout') return (await settled) ?? offlinePage(url);
  return offlinePage(url);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin && request.mode === 'navigate') {
    if (url.pathname.startsWith('/api/') || url.pathname === '/healthz') return;
    event.respondWith(navigation(event, url));
    return;
  }

  if (sameOrigin && request.headers.get('rsc') === '1') {
    // Offline, Next falls back to loading the whole page, which comes from its saved copy.
    event.respondWith(
      fetch(request).catch(() => new Response('offline', { status: 503, statusText: 'Offline' })),
    );
    return;
  }

  if (sameOrigin && url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(request, { ignoreVary: true });
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)));
        }
        return response;
      })(),
    );
    return;
  }

  if (!sameOrigin && request.destination === 'image' && url.protocol.startsWith('http')) {
    event.respondWith(images.handle({ event, request }).catch(() => fetch(request)));
  }
});
