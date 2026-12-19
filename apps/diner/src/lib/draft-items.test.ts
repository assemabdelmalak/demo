import { describe, expect, it, vi } from 'vitest';

import { type SessionItemView, type SessionState, SessionStore, uuidv7 } from '@radd/shared';
import { type PricedOrderLine } from '@radd/shared/ordering/order-line';

import { draftHandle, editedItem } from './draft-items';

const API = 'https://api.test';
const ME = uuidv7();
const SALAD = uuidv7();

function item(overrides: Partial<SessionItemView> = {}): SessionItemView {
  return {
    id: uuidv7(),
    participantId: ME,
    menuItemId: SALAD,
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 650,
    optionsPriceMinor: 0,
    lineTotalMinor: 650,
    name: { en: 'Fattoush' },
    variantName: null,
    optionsSnapshot: [],
    removedIngredients: [],
    status: 'draft',
    roundId: null,
    shares: [],
    flags: [],
    priceChangedFromMinor: null,
    rejectionReason: null,
    voidedReason: null,
    ...overrides,
  };
}

function state(items: SessionItemView[] = [], version = 7): SessionState {
  return {
    session: {
      id: uuidv7(),
      status: 'open',
      version,
      isLocked: false,
      hostParticipantId: ME,
      orderingMode: 'diner_direct',
      groupOrdering: true,
      openedAt: '2026-12-18T17:00:00.000Z',
      splitMode: 'by_person',
      lbpRateSnapshot: null,
    },
    me: { participantId: ME },
    participants: [],
    items,
    rounds: [],
    waiterCalls: [],
    billSummary: null,
  };
}

const line = (overrides: Partial<PricedOrderLine> = {}): PricedOrderLine => ({
  menuItemId: SALAD,
  variantId: null,
  quantity: 2,
  optionIds: [],
  removedIngredientIds: [],
  note: 'No ice',
  unitPriceMinor: 650,
  optionsPriceMinor: 0,
  lineTotalMinor: 1300,
  name: { en: 'Fattoush' },
  variantName: null,
  options: [],
  removedIngredients: [],
  categoryId: uuidv7(),
  ...overrides,
});

const request = {
  menuItemId: SALAD,
  variantId: null,
  quantity: 2,
  optionIds: [],
  removedIngredientIds: [],
  note: '  ',
};

function setup(read: SessionState) {
  const store = new SessionStore();
  store.replace(read);
  return store;
}

describe('draftHandle', () => {
  it('adds with the given key, and shows the line before the table’s event comes', async () => {
    const read = state();
    const store = setup(read);
    const added = item({ quantity: 2, lineTotalMinor: 1300 });
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({ session: { ...read.session, version: 8 }, item: added }, { status: 201 }),
      ),
    );
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: store.getSnapshot().state,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl,
    });
    await expect(handle.add(request, line(), 'key-1')).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/${read.session.id}/items`);
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store' });
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('key-1');
    // A blank note is sent as none.
    expect(JSON.parse(init?.body as string)).toEqual({
      menuItemId: SALAD,
      variantId: null,
      quantity: 2,
      optionIds: [],
      removedIngredientIds: [],
      note: null,
    });
    expect(store.getSnapshot().state?.items).toEqual([added]);
  });

  it('says why an add was refused, and shows nothing', async () => {
    const read = state();
    const store = setup(read);
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl: () =>
        Promise.resolve(Response.json({ code: 'ITEM_UNAVAILABLE' }, { status: 409 })),
    });
    await expect(handle.add(request, line(), 'k')).resolves.toEqual({
      ok: false,
      problem: 'ITEM_UNAVAILABLE',
    });
    expect(store.getSnapshot().state?.items).toEqual([]);
  });

  it('counts a dropped connection as a failure to try again', async () => {
    const read = state();
    const store = setup(read);
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl: () => Promise.reject(new TypeError('offline')),
    });
    await expect(handle.add(request, line(), 'k')).resolves.toEqual({
      ok: false,
      problem: 'FAILED',
    });
  });

  it('shows an edit at once and puts the line back when it is refused', async () => {
    const before = item();
    const read = state([before]);
    const store = setup(read);
    let answer: (res: Response) => void = () => undefined;
    const fetchImpl = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl,
      newKey: () => 'edit-key',
    });
    const pending = handle.edit(before.id, request, line());
    expect(store.getSnapshot().state?.items[0]).toMatchObject({ quantity: 2, note: 'No ice' });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/${read.session.id}/items/${before.id}`);
    expect(init?.method).toBe('PATCH');
    answer(Response.json({ code: 'NOT_ITEM_OWNER' }, { status: 403 }));
    await expect(pending).resolves.toEqual({ ok: false, problem: 'ITEM_NOT_DRAFT' });
    expect(store.getSnapshot().state?.items).toEqual([before]);
  });

  it('keeps an accepted edit as the server priced it', async () => {
    const before = item();
    const read = state([before]);
    const store = setup(read);
    const after = { ...before, quantity: 2, lineTotalMinor: 1300 };
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl: () =>
        Promise.resolve(Response.json({ session: { ...read.session, version: 8 }, item: after })),
    });
    await expect(handle.edit(before.id, request, line())).resolves.toEqual({ ok: true });
    expect(store.getSnapshot().state?.items).toEqual([after]);
  });

  it('does not edit a line it does not know', async () => {
    const read = state();
    const fetchImpl = vi.fn<typeof fetch>();
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => setup(read).optimistic(apply),
      fetchImpl,
    });
    await expect(handle.edit(uuidv7(), request, line())).resolves.toEqual({
      ok: false,
      problem: 'ITEM_NOT_DRAFT',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('removes at once with no body, and brings the line back on a refusal', async () => {
    const mine = item();
    const read = state([mine]);
    const store = setup(read);
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ code: 'RATE_LIMITED' }, { status: 429 })),
    );
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl,
    });
    const pending = handle.remove(mine.id);
    expect(store.getSnapshot().state?.items).toEqual([]);
    await expect(pending).resolves.toEqual({ ok: false, problem: 'RATE_LIMITED' });
    expect(store.getSnapshot().state?.items).toEqual([mine]);
    const init = fetchImpl.mock.calls[0]?.[1];
    expect(init?.method).toBe('DELETE');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
  });

  it('keeps a removed line away until the table reaches the answer’s version', async () => {
    const mine = item();
    const read = state([mine]);
    const store = setup(read);
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl: () =>
        Promise.resolve(
          Response.json({ session: { ...read.session, version: 8 }, itemId: mine.id }),
        ),
    });
    await expect(handle.remove(mine.id)).resolves.toEqual({ ok: true });
    expect(store.getSnapshot().state?.items).toEqual([]);
  });

  it('shows a split at once, sends it whole, and keeps the server’s split (P4-T06)', async () => {
    const mine = item();
    const read = state([mine]);
    const store = setup(read);
    const NOUR = uuidv7();
    const split = [
      { participantId: NOUR, weight: 1 },
      { participantId: ME, weight: 1 },
    ];
    const stored = { ...mine, shares: [...split].reverse() };
    let answer: (res: Response) => void = () => undefined;
    const fetchImpl = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl,
      newKey: () => 'share-key',
    });
    const pending = handle.share(mine.id, split);
    expect(store.getSnapshot().state?.items[0]?.shares).toEqual(split);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${API}/v1/public/sessions/${read.session.id}/items/${mine.id}/shares`);
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(init?.body as string)).toEqual({ shares: split });
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('share-key');
    answer(Response.json({ session: { ...read.session, version: 8 }, item: stored }));
    await expect(pending).resolves.toEqual({ ok: true });
    expect(store.getSnapshot().state?.items).toEqual([stored]);
  });

  it('takes a refused split back and says why', async () => {
    const mine = item({ shares: [] });
    const read = state([mine]);
    const store = setup(read);
    const handle = draftHandle({
      apiUrl: API,
      sessionId: read.session.id,
      state: read,
      optimistic: (apply) => store.optimistic(apply),
      fetchImpl: () =>
        Promise.resolve(Response.json({ code: 'SHARE_TARGET_INVALID' }, { status: 409 })),
    });
    await expect(
      handle.share(mine.id, [
        { participantId: ME, weight: 1 },
        { participantId: uuidv7(), weight: 1 },
      ]),
    ).resolves.toEqual({ ok: false, problem: 'SHARE_TARGET_INVALID' });
    expect(store.getSnapshot().state?.items).toEqual([mine]);
  });
});

describe('editedItem', () => {
  it('takes the new choices and the phone’s price', () => {
    const before = item();
    expect(editedItem(before, line())).toMatchObject({
      id: before.id,
      quantity: 2,
      note: 'No ice',
      lineTotalMinor: 1300,
    });
  });
});
