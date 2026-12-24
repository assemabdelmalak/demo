import { describe, expect, it } from 'vitest';

import {
  forgetUrl,
  injectRequested,
  injectSavedAt,
  isMenuPath,
  isRequestedPath,
  isSavablePath,
  MAX_SAVED_RESTAURANTS,
  MAX_SAVED_URLS,
  NO_SAVED_MENUS,
  pageKey,
  parseSavedMenus,
  parseSaveRequest,
  planSave,
  SAVE_MENU_MESSAGE,
  savedCopyKeys,
  type SavedMenus,
  type SaveMenuRequest,
} from './saved-menus';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-12T10:00:00.000Z';
const LATER = '2026-12-12T11:00:00.000Z';

function request(overrides: Partial<SaveMenuRequest> = {}): SaveMenuRequest {
  return {
    type: SAVE_MENU_MESSAGE,
    restaurantId: ID_A,
    name: 'Beit Tayta',
    version: 3,
    menuUrl: '/r/beit-tayta',
    urls: ['/r/beit-tayta', '/r/beit-tayta/d/dish-1', '/privacy', '/allergen-notice'],
    ...overrides,
  };
}

function savedIndex(req: SaveMenuRequest, savedAt = NOW): SavedMenus {
  const { type: _type, ...menu } = req;
  return { menus: [{ ...menu, savedAt }] };
}

describe('isSavablePath', () => {
  it.each([
    '/r/beit-tayta',
    '/r/beit-tayta?c=abc',
    '/t/qr-token',
    '/r/beit-tayta/d/dish-1',
    '/privacy',
    '/allergen-notice',
  ])('saves %s', (path) => {
    expect(isSavablePath(path)).toBe(true);
  });

  it.each([
    '/preview/token',
    '/receipt/token',
    '/offline',
    '/',
    '//evil.example/r/x',
    'https://evil.example/r/x',
    '/r/../preview/token',
    '/r/./x',
    '/r\\x',
    '/r/x/d',
    '/t/x/d/y',
    '/api/revalidate',
  ])('never saves %s', (path) => {
    expect(isSavablePath(path)).toBe(false);
  });

  it('tells a menu from its dishes', () => {
    expect(isMenuPath('/r/x')).toBe(true);
    expect(isMenuPath('/t/x?c=1')).toBe(true);
    expect(isMenuPath('/r/x/d/y')).toBe(false);
    expect(isMenuPath('/privacy')).toBe(false);
  });
});

describe('page keys', () => {
  it('keeps the path and query, never the origin or fragment', () => {
    expect(pageKey(new URL('https://menu.example/r/x?c=1#top'))).toBe('/r/x?c=1');
  });

  it('falls back to the page without its query', () => {
    expect(savedCopyKeys(new URL('https://menu.example/r/x?q=fish'))).toEqual([
      '/r/x?q=fish',
      '/r/x',
    ]);
    expect(savedCopyKeys(new URL('https://menu.example/r/x'))).toEqual(['/r/x']);
  });
});

describe('parseSaveRequest', () => {
  it('accepts a well-formed request and keeps the menu address first', () => {
    const parsed = parseSaveRequest({ ...request(), urls: ['/privacy', '/r/beit-tayta'] });
    expect(parsed?.urls).toEqual(['/r/beit-tayta', '/privacy']);
  });

  it('drops addresses that may not be saved and caps the list', () => {
    const many = Array.from({ length: MAX_SAVED_URLS + 20 }, (_, i) => `/r/x/d/${String(i)}`);
    const parsed = parseSaveRequest(request({ urls: ['/preview/secret', '//evil', ...many] }));
    expect(parsed?.urls).toHaveLength(MAX_SAVED_URLS);
    expect(parsed?.urls).not.toContain('/preview/secret');
  });

  it.each([
    ['another message', { ...request(), type: 'other' }],
    ['a bad restaurant ID', request({ restaurantId: 'nope' })],
    ['a version below 1', request({ version: 0 })],
    ['a dish as the menu', request({ menuUrl: '/r/x/d/y' })],
    ['the preview as the menu', request({ menuUrl: '/preview/token' })],
    ['a long name', request({ name: 'x'.repeat(201) })],
  ])('refuses %s', (_label, data) => {
    expect(parseSaveRequest(data)).toBeNull();
  });
});

describe('parseSavedMenus', () => {
  it('reads what it wrote', () => {
    const index = savedIndex(request());
    expect(parseSavedMenus(JSON.stringify(index))).toEqual(index);
  });

  it('treats a missing or damaged index as empty', () => {
    expect(parseSavedMenus(null)).toEqual(NO_SAVED_MENUS);
    expect(parseSavedMenus('{not json')).toEqual(NO_SAVED_MENUS);
    expect(parseSavedMenus(JSON.stringify({ menus: 'x' }))).toEqual(NO_SAVED_MENUS);
  });

  it('drops entries that are not menus', () => {
    const index = savedIndex(request());
    const text = JSON.stringify({ menus: [null, 4, { ...index.menus[0], savedAt: 'soon' }] });
    expect(parseSavedMenus(text)).toEqual(NO_SAVED_MENUS);
  });
});

describe('planSave', () => {
  it('fetches every page of a restaurant not saved before', () => {
    const plan = planSave(NO_SAVED_MENUS, request(), NOW, new Set());
    expect(plan.fetch).toEqual(request().urls);
    expect(plan.remove).toEqual([]);
    expect(plan.index.menus[0]?.savedAt).toBe(NOW);
  });

  it('fetches only what is missing for the same version, and keeps its saved time', () => {
    const index = savedIndex(request());
    const plan = planSave(index, request(), LATER, new Set(['/r/beit-tayta', '/privacy']));
    expect(plan.fetch).toEqual(['/r/beit-tayta/d/dish-1', '/allergen-notice']);
    expect(plan.remove).toEqual([]);
    expect(plan.index.menus[0]?.savedAt).toBe(NOW);
  });

  it('replaces the whole older version with a newer one', () => {
    const index = savedIndex(request());
    const newer = request({
      version: 4,
      urls: ['/r/beit-tayta', '/r/beit-tayta/d/dish-2', '/privacy', '/allergen-notice'],
    });
    const plan = planSave(index, newer, LATER, new Set(index.menus[0]?.urls));
    expect(plan.fetch).toEqual(newer.urls);
    // A dish no longer on the menu goes; the pages still listed are fetched again.
    expect(plan.remove).toEqual(['/r/beit-tayta/d/dish-1']);
    expect(plan.index.menus).toHaveLength(1);
    expect(plan.index.menus[0]).toMatchObject({ version: 4, savedAt: LATER });
  });

  it('keeps the most recent restaurants and never removes a page another one lists', () => {
    let index: SavedMenus = NO_SAVED_MENUS;
    const ids = Array.from(
      { length: MAX_SAVED_RESTAURANTS + 1 },
      (_, i) => `${String(i).repeat(8)}-0000-4000-8000-000000000000`,
    );
    let last = planSave(index, request(), NOW, new Set());
    ids.forEach((id, i) => {
      last = planSave(
        index,
        request({
          restaurantId: id,
          menuUrl: `/r/r${String(i)}`,
          urls: [`/r/r${String(i)}`, '/privacy'],
        }),
        NOW,
        new Set(),
      );
      index = last.index;
    });
    expect(index.menus).toHaveLength(MAX_SAVED_RESTAURANTS);
    expect(index.menus[0]?.menuUrl).toBe(`/r/r${String(MAX_SAVED_RESTAURANTS)}`);
    // The oldest restaurant's menu goes; the shared notice page stays.
    expect(last.remove).toEqual(['/r/r0']);
  });

  it('moves a restaurant visited again to the front', () => {
    const index: SavedMenus = {
      menus: [
        ...savedIndex(request({ restaurantId: ID_B, menuUrl: '/r/b', urls: ['/r/b'] })).menus,
        ...savedIndex(request()).menus,
      ],
    };
    const plan = planSave(index, request(), LATER, new Set(request().urls));
    expect(plan.index.menus.map((menu) => menu.restaurantId)).toEqual([ID_A, ID_B]);
    expect(plan.fetch).toEqual([]);
  });
});

describe('forgetUrl', () => {
  it('drops a whole restaurant when its menu is gone', () => {
    const index = savedIndex(request());
    const forgotten = forgetUrl(index, '/r/beit-tayta');
    expect(forgotten.index.menus).toEqual([]);
    expect(new Set(forgotten.remove)).toEqual(new Set(request().urls));
  });

  it('drops one dish that is gone and keeps the rest', () => {
    const index = savedIndex(request());
    const forgotten = forgetUrl(index, '/r/beit-tayta/d/dish-1');
    expect(forgotten.index.menus[0]?.urls).not.toContain('/r/beit-tayta/d/dish-1');
    expect(forgotten.remove).toEqual(['/r/beit-tayta/d/dish-1']);
  });

  it('keeps a page another restaurant still lists', () => {
    const index: SavedMenus = {
      menus: [
        ...savedIndex(request()).menus,
        ...savedIndex(request({ restaurantId: ID_B, menuUrl: '/r/b', urls: ['/r/b', '/privacy'] }))
          .menus,
      ],
    };
    const forgotten = forgetUrl(index, '/r/beit-tayta');
    expect(forgotten.remove).not.toContain('/privacy');
    expect(forgotten.index.menus.map((menu) => menu.restaurantId)).toEqual([ID_B]);
  });
});

describe('marking a page', () => {
  const html = '<!DOCTYPE html><html lang="en" dir="ltr"><head></head><body></body></html>';

  it('marks a saved copy with its time', () => {
    expect(injectSavedAt(html, NOW)).toContain(`<html data-saved-at="${NOW}" lang="en"`);
  });

  it('writes nothing that is not a time', () => {
    expect(injectSavedAt(html, '"><script>')).toBe(html);
    expect(injectSavedAt('<body></body>', NOW)).toBe('<body></body>');
  });

  it('marks the offline page with the address it stands in for, escaped', () => {
    expect(injectRequested(html, '/r/x?q=a&b="c"')).toContain(
      '<html data-requested="/r/x?q=a&amp;b=&quot;c&quot;" lang="en"',
    );
  });

  it('goes back only to a path on this site', () => {
    expect(isRequestedPath('/r/x')).toBe(true);
    expect(isRequestedPath('//evil.example')).toBe(false);
    expect(isRequestedPath('/\\evil.example')).toBe(false);
    expect(isRequestedPath('https://evil.example')).toBe(false);
    expect(isRequestedPath('/r/x\n')).toBe(false);
    expect(isRequestedPath(undefined)).toBe(false);
    expect(injectRequested(html, '//evil.example')).toBe(html);
  });
});
