import { describe, expect, it, vi } from 'vitest';

import { handleRevalidate, REVALIDATE_SECRET_HEADER, secretMatches } from './revalidate';

const SECRET = 'a-long-shared-secret';
const TAG = 'menu:0199f2a4-5b6c-7d8e-9f01-000000000900';

function call(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://diner.test/api/revalidate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [REVALIDATE_SECRET_HEADER]: SECRET, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('secretMatches', () => {
  it('matches only the exact secret', () => {
    expect(secretMatches(SECRET, SECRET)).toBe(true);
    expect(secretMatches(`${SECRET}x`, SECRET)).toBe(false);
    expect(secretMatches(SECRET.slice(0, -1), SECRET)).toBe(false);
    expect(secretMatches(SECRET.toUpperCase(), SECRET)).toBe(false);
  });

  it('never matches a missing or empty secret, on either side', () => {
    expect(secretMatches(null, SECRET)).toBe(false);
    expect(secretMatches('', SECRET)).toBe(false);
    expect(secretMatches('', '')).toBe(false);
    expect(secretMatches(SECRET, '')).toBe(false);
  });
});

describe('handleRevalidate', () => {
  it("revalidates each menu tag the API sends ({ tags: [...] }, the publish's body)", async () => {
    const revalidate = vi.fn();
    const other = 'menu:0199f2a4-5b6c-7d8e-9f01-000000000901';
    expect(await handleRevalidate(call({ tags: [TAG, other, TAG] }), SECRET, revalidate)).toEqual({
      status: 200,
      tags: [TAG, other],
    });
    expect(revalidate.mock.calls).toEqual([[TAG], [other]]);
  });

  it.each([
    ['no secret', { [REVALIDATE_SECRET_HEADER]: '' }],
    ['a wrong secret', { [REVALIDATE_SECRET_HEADER]: 'guess' }],
  ])('refuses %s before reading the body', async (_case, headers) => {
    const revalidate = vi.fn();
    const request = call({ tags: [TAG] }, headers);
    const json = vi.spyOn(request, 'json');
    expect(await handleRevalidate(request, SECRET, revalidate)).toEqual({ status: 401 });
    expect(json).not.toHaveBeenCalled();
    expect(revalidate).not.toHaveBeenCalled();
  });

  it('refuses every call when the diner has no secret configured', async () => {
    const revalidate = vi.fn();
    const request = call({ tags: [TAG] }, { [REVALIDATE_SECRET_HEADER]: '' });
    expect(await handleRevalidate(request, '', revalidate)).toEqual({ status: 401 });
    expect(revalidate).not.toHaveBeenCalled();
  });

  it.each([
    ['a body that is not JSON', '{not json'],
    ["the plan's single { tag }", { tag: TAG }],
    ['a tag that is not a menu tag', { tags: ['dashboard'] }],
    ['a menu tag without a restaurant ID', { tags: ['menu:abc'] }],
    ['no tags', { tags: [] }],
    ['too many tags', { tags: Array.from({ length: 11 }, () => TAG) }],
    ['an unknown field', { tags: [TAG], path: '/' }],
  ])('refuses %s', async (_case, body) => {
    const revalidate = vi.fn();
    expect(await handleRevalidate(call(body), SECRET, revalidate)).toEqual({ status: 400 });
    expect(revalidate).not.toHaveBeenCalled();
  });

  it('refuses a body that is not declared as JSON', async () => {
    const revalidate = vi.fn();
    const request = call({ tags: [TAG] }, { 'content-type': 'text/plain' });
    expect(await handleRevalidate(request, SECRET, revalidate)).toEqual({ status: 415 });
    expect(revalidate).not.toHaveBeenCalled();
  });
});
