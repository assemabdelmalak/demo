import { describe, expect, it, vi } from 'vitest';

import { createApiClient } from '@radd/api-client';
import { buildMenuSnapshot, menuCache, versionedSnapshot } from '@radd/shared';

import { loadLiveAvailability, loadSnapshot, resolveRestaurant, resolveTable } from './menu-loader';

const RID = '0199f2a4-5b6c-7d8e-9f01-000000000900';
const TABLE = '0199f2a4-5b6c-7d8e-9f01-000000000901';

const content = buildMenuSnapshot({
  restaurant: {
    id: RID,
    slug: 'beit-tayta',
    name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
    description: null,
    address: null,
    city: 'Beirut',
    phone: null,
    whatsappNumber: null,
    instagramHandle: null,
    logo: null,
    cover: null,
    theme: { preset: 'zaatar' },
    menuLayout: 'list',
    timezone: 'Asia/Beirut',
    enabledLocales: ['en', 'ar'],
    defaultLocale: 'en',
    baseCurrency: 'USD',
    showSecondaryCurrency: true,
    lbpRoundingStep: 5000,
    lbpRoundingMode: 'nearest',
    taxRateBps: 1100,
    taxInclusive: true,
    taxAppliesToService: true,
    serviceChargeBps: 1000,
    serviceChargeLabel: { en: 'Service' },
    orderingMode: 'diner_with_approval',
    groupOrderingEnabled: true,
    openingHours: [],
  },
  categories: [],
  items: [],
  modifierGroups: [],
  faq: [],
});
const snapshot = (version: number) => versionedSnapshot(content, version, '2026-12-12T08:00:00Z');
const profile = {
  id: RID,
  slug: 'beit-tayta',
  name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
  logo: null,
  theme: { preset: 'zaatar' },
  timezone: 'Asia/Beirut',
  locales: ['en', 'ar'],
  defaultLocale: 'en',
};
const restaurant = { restaurant: profile, menuVersion: 3, openStatus: null };

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ type: 'about:blank', status, code, ...extra }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

/** A client whose `fetch` answers from `routes` by path, recording every request. */
function fakeApi(routes: Record<string, () => Response>) {
  const requests: Request[] = [];
  const fetch = vi.fn((request: Request) => {
    requests.push(request);
    const answer = routes[new URL(request.url).pathname];
    return Promise.resolve(answer ? answer() : new Response('not routed', { status: 599 }));
  });
  return { api: createApiClient({ baseUrl: 'http://api.test', fetch }), requests };
}

describe('resolveTable', () => {
  const path = '/v1/public/tables/abc123';

  it('answers the table, its restaurant and the current version, read fresh every time', async () => {
    const value = {
      ...restaurant,
      table: { id: TABLE, label: '12', area: null },
      orderingMode: 'diner_with_approval',
      session: null,
    };
    const { api, requests } = fakeApi({ [path]: () => Response.json(value) });
    expect(await resolveTable(api, 'abc123')).toEqual({ kind: 'ok', value });
    expect(requests[0]?.cache).toBe('no-store');
  });

  it.each([
    ['an unknown or regenerated code', problem(404, 'TABLE_NOT_FOUND')],
    ['a table switched off', problem(410, 'TABLE_INACTIVE')],
  ])('shows one "no longer active" page for %s', async (_case, answer) => {
    const { api } = fakeApi({ [path]: () => answer });
    expect(await resolveTable(api, 'abc123')).toEqual({ kind: 'qr-inactive' });
  });

  it('says the menu is not available when the restaurant is not live', async () => {
    const { api } = fakeApi({ [path]: () => problem(404, 'NOT_FOUND') });
    expect(await resolveTable(api, 'abc123')).toEqual({ kind: 'unavailable' });
  });

  it('never sends a code longer than the API accepts', async () => {
    const { api, requests } = fakeApi({});
    expect(await resolveTable(api, 'x'.repeat(65))).toEqual({ kind: 'qr-inactive' });
    expect(requests).toHaveLength(0);
  });

  it('fails loudly on anything else, so the page offers to try again', async () => {
    const { api } = fakeApi({ [path]: () => new Response(null, { status: 503 }) });
    await expect(resolveTable(api, 'abc123')).rejects.toThrow('(503)');
  });
});

describe('resolveRestaurant', () => {
  const path = '/v1/public/restaurants/beit-tayta';

  it('answers a live restaurant, read fresh every time', async () => {
    const { api, requests } = fakeApi({ [path]: () => Response.json(restaurant) });
    expect(await resolveRestaurant(api, 'beit-tayta')).toEqual({ kind: 'ok', value: restaurant });
    expect(requests[0]?.cache).toBe('no-store');
  });

  it('says the menu is not available for an unknown, draft or suspended restaurant', async () => {
    const { api } = fakeApi({ [path]: () => problem(404, 'NOT_FOUND') });
    expect(await resolveRestaurant(api, 'beit-tayta')).toEqual({ kind: 'unavailable' });
  });

  it('never sends a link longer than the API accepts', async () => {
    const { api, requests } = fakeApi({});
    expect(await resolveRestaurant(api, 'x'.repeat(65))).toEqual({ kind: 'unavailable' });
    expect(requests).toHaveLength(0);
  });
});

describe('loadSnapshot', () => {
  const version = (n: number) => `/v1/public/menus/${RID}/versions/${String(n)}`;

  it("keeps a version until a publish revalidates the restaurant's tag", async () => {
    const { api, requests } = fakeApi({ [version(3)]: () => Response.json(snapshot(3)) });
    expect(await loadSnapshot(api, RID, 3)).toEqual({ kind: 'ok', snapshot: snapshot(3) });
    expect(requests[0]?.cache).toBe('force-cache');
    // openapi-fetch puts the Next option on the request, where Next's fetch reads it.
    expect((requests[0] as Request & { next?: unknown }).next).toEqual({
      tags: [menuCache.tag(RID)],
    });
  });

  it('follows a replaced version to the current one, once', async () => {
    const { api, requests } = fakeApi({
      [version(3)]: () => problem(410, 'GONE', { current: 4 }),
      [version(4)]: () => Response.json(snapshot(4)),
    });
    expect(await loadSnapshot(api, RID, 3)).toEqual({ kind: 'ok', snapshot: snapshot(4) });
    expect(requests).toHaveLength(2);
  });

  it('asks the diner to try again when the current one is replaced too, and never loops', async () => {
    const { api, requests } = fakeApi({
      [version(3)]: () => problem(410, 'GONE', { current: 4 }),
      [version(4)]: () => problem(410, 'GONE', { current: 5 }),
      [version(5)]: () => Response.json(snapshot(5)),
    });
    expect(await loadSnapshot(api, RID, 3)).toEqual({ kind: 'retry' });
    expect(requests).toHaveLength(2);
  });

  it.each([
    ['names no current version', {}],
    ['names an older one', { current: 2 }],
  ])('asks the diner to try again when the 410 %s', async (_case, extra) => {
    const { api, requests } = fakeApi({ [version(3)]: () => problem(410, 'GONE', extra) });
    expect(await loadSnapshot(api, RID, 3)).toEqual({ kind: 'retry' });
    expect(requests).toHaveLength(1);
  });

  it('says the menu is not available when the restaurant stopped being live', async () => {
    const { api } = fakeApi({ [version(3)]: () => problem(404, 'NOT_FOUND') });
    expect(await loadSnapshot(api, RID, 3)).toEqual({ kind: 'unavailable' });
  });

  it('refuses an answer that is not a menu', async () => {
    const { api } = fakeApi({ [version(3)]: () => Response.json({ schema: 99 }) });
    await expect(loadSnapshot(api, RID, 3)).rejects.toThrow();
  });
});

describe('loadLiveAvailability', () => {
  const path = `/v1/public/restaurants/${RID}/availability`;
  const answer = (lbpRate: number) => ({
    version: 3,
    unavailableItemIds: [],
    unavailableOptionIds: [],
    closedCategoryIds: [],
    closedItemIds: [],
    lbpRate,
    at: '2026-12-12T08:00:00.000Z',
  });

  it('reads the whole availability answer, fresh on every visit', async () => {
    const { api, requests } = fakeApi({ [path]: () => Response.json(answer(90_000)) });
    expect(await loadLiveAvailability(api, RID)).toEqual(answer(90_000));
    expect(requests[0]?.cache).toBe('no-store');
  });

  it('gives no answer, never a guess, when the answer is missing or not an answer', async () => {
    expect(
      await loadLiveAvailability(fakeApi({ [path]: () => problem(404, 'NOT_FOUND') }).api, RID),
    ).toBe(null);
    expect(
      await loadLiveAvailability(
        fakeApi({ [path]: () => Response.json({ lbpRate: 1.5 }) }).api,
        RID,
      ),
    ).toBe(null);
    expect(await loadLiveAvailability(fakeApi({}).api, RID)).toBeNull();
  });

  it('gives no answer when the API cannot be reached', async () => {
    const api = createApiClient({
      baseUrl: 'http://api.test',
      fetch: () => Promise.reject(new Error('connection refused')),
    });
    expect(await loadLiveAvailability(api, RID)).toBeNull();
  });
});
