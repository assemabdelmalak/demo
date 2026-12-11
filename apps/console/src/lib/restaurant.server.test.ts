import { cookies, headers } from 'next/headers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadRestaurants, ownerHome, requireRestaurant } from './restaurant.server';

vi.mock('next/headers', () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));
vi.mock('@radd/config/env', () => ({
  loadEnv: () => ({ API_PUBLIC_URL: 'http://api.test', CONSOLE_PUBLIC_URL: 'http://app.test' }),
}));

const ORG = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
const RID_A = '0199f2a4-5b6c-7d8e-9f01-0000000000a1';
const RID_B = '0199f2a4-5b6c-7d8e-9f01-0000000000b2';

const restaurant = (id: string) => ({
  id,
  organizationId: ORG,
  slug: id.slice(-2),
  name: { en: `Restaurant ${id.slice(-2)}` },
  status: 'draft',
  defaultLocale: 'en',
  timezone: 'Asia/Beirut',
  createdAt: '2026-12-01T00:00:00.000Z',
});

let sent: Request[] = [];

function apiAnswers(response: Response) {
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((request: Request) => {
      sent.push(request);
      return Promise.resolve(response.clone());
    }),
  );
}

function lastUsed(id: string | null) {
  vi.mocked(cookies).mockResolvedValue({
    get: (name: string) =>
      name === 'radd_console_restaurant' && id !== null ? { name, value: id } : undefined,
  } as never);
}

beforeEach(() => {
  vi.mocked(headers).mockResolvedValue(new Headers({ 'x-radd-path': `/r/${RID_A}/team` }));
  lastUsed(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadRestaurants', () => {
  it("lists the active organisation's restaurants in one page", async () => {
    apiAnswers(Response.json({ items: [restaurant(RID_A)], nextCursor: null }));
    await expect(loadRestaurants()).resolves.toEqual([restaurant(RID_A)]);
    expect(sent[0]?.url).toBe('http://api.test/v1/restaurants?limit=100');
  });

  it('sends a signed-out visitor to sign-in and back', async () => {
    apiAnswers(Response.json({ code: 'UNAUTHENTICATED' }, { status: 401 }));
    await expect(loadRestaurants()).rejects.toThrow(
      `redirect:/sign-in?next=${encodeURIComponent(`/r/${RID_A}/team`)}`,
    );
  });

  it('fails loudly, not as "no restaurant", when the API is down', async () => {
    apiAnswers(Response.json({ code: 'INTERNAL' }, { status: 500 }));
    await expect(loadRestaurants()).rejects.toThrow('GET /v1/restaurants answered 500');
  });
});

describe('requireRestaurant', () => {
  it('returns the restaurant the API shows the visitor', async () => {
    apiAnswers(Response.json(restaurant(RID_B)));
    await expect(requireRestaurant(RID_B)).resolves.toMatchObject({ id: RID_B });
    expect(sent[0]?.url).toBe(`http://api.test/v1/restaurants/${RID_B}`);
  });

  it('answers 404 for a malformed ID without asking the API, and for one it does not show', async () => {
    apiAnswers(Response.json(restaurant(RID_B)));
    await expect(requireRestaurant('../admin')).rejects.toThrow('not-found');
    expect(sent).toHaveLength(0);
    // Another organisation's restaurant: the API answers 404, as for one that does not exist.
    apiAnswers(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));
    await expect(requireRestaurant(RID_A)).rejects.toThrow('not-found');
  });

  it('sends a signed-out visitor to sign-in, and fails loudly otherwise', async () => {
    apiAnswers(Response.json({ code: 'UNAUTHENTICATED' }, { status: 401 }));
    await expect(requireRestaurant(RID_A)).rejects.toThrow('redirect:/sign-in?next=');
    apiAnswers(Response.json({ code: 'INTERNAL' }, { status: 503 }));
    await expect(requireRestaurant(RID_A)).rejects.toThrow('answered 503');
  });
});

describe('ownerHome', () => {
  it('reopens the restaurant used last if it is still listed', async () => {
    apiAnswers(Response.json({ items: [restaurant(RID_A), restaurant(RID_B)], nextCursor: null }));
    lastUsed(RID_B);
    await expect(ownerHome()).resolves.toBe(`/r/${RID_B}/menu`);
  });

  it('ignores a remembered restaurant the API does not list for the visitor', async () => {
    apiAnswers(Response.json({ items: [restaurant(RID_A)], nextCursor: null }));
    lastUsed(RID_B);
    await expect(ownerHome()).resolves.toBe(`/r/${RID_A}/menu`);
  });

  it('goes to "Create your restaurant" when there is none', async () => {
    apiAnswers(Response.json({ items: [], nextCursor: null }));
    await expect(ownerHome()).resolves.toBe('/onboarding/restaurant');
  });
});
