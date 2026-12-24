import { describe, expect, it, vi } from 'vitest';

import {
  type SessionItemView,
  type SessionState,
  type SessionStateParticipant,
  type TableBill,
  tableBillSchema,
  uuidv7,
} from '@radd/shared';
import { type BillPerson } from '@radd/shared/billing';

import { CallStore } from './call-store';
import {
  BILL_READ_WAIT_MS,
  type BillAnswer,
  billCalls,
  billCards,
  billMoney,
  billSignature,
  notOnBillYet,
  payablePeople,
  percentText,
  TableBillStore,
} from './table-bill';

const API = 'https://api.test';
const SESSION = uuidv7();
const RAMI = uuidv7();
const NOUR = uuidv7();
const LINA = uuidv7();
const HUMMUS = uuidv7();
const FATTOUSH = uuidv7();

function card(participantId: string, overrides: Partial<BillPerson> = {}): BillPerson {
  return {
    participantId,
    items: [],
    itemsMinor: 0,
    discountMinor: 0,
    subtotalMinor: 0,
    serviceMinor: 0,
    taxMinor: 0,
    ownTotalMinor: 0,
    totalMinor: 0,
    secondary: { currency: 'LBP', minor: 0 },
    paidMinor: 0,
    dueMinor: 0,
    overpaidMinor: 0,
    status: 'paid',
    coveredByIds: [],
    ...overrides,
  };
}

/** Someone who owes `totalMinor`, of which `paidMinor` came in. */
function owing(participantId: string, totalMinor: number, paidMinor = 0): BillPerson {
  const dueMinor = totalMinor - paidMinor;
  return card(participantId, {
    totalMinor,
    paidMinor,
    dueMinor,
    status: dueMinor === 0 ? 'paid' : paidMinor > 0 ? 'partial' : 'unpaid',
  });
}

function bill(version: number, people: BillPerson[] = [owing(RAMI, 1500)]): TableBill {
  return tableBillSchema.parse({
    session: {
      id: SESSION,
      status: 'open',
      version,
      isLocked: false,
      hostParticipantId: RAMI,
      orderingMode: 'diner_direct',
      groupOrdering: true,
      openedAt: '2026-12-24T17:00:00.000Z',
      splitMode: 'by_person',
      lbpRateSnapshot: null,
      billRequestedAt: null,
    },
    money: {
      currency: 'USD',
      showSecondary: true,
      lbpRate: 89_500,
      rateLocked: false,
      lbpRoundingStep: 5_000,
      lbpRoundingMode: 'nearest',
      serviceBps: 1_000,
      taxBps: 1_100,
      taxInclusive: true,
    },
    split: {
      chosen: 'by_person',
      inForce: 'by_person',
      includeEveryone: false,
      customAmounts: null,
      customLeftMinor: null,
      changeable: true,
    },
    lines: [],
    people,
    totals: null,
    notes: [],
  } satisfies TableBill);
}

const ok = (answered: TableBill): BillAnswer => ({ ok: true, bill: answered });

function person(
  id: string,
  displayName: string,
  overrides: Partial<SessionStateParticipant> = {},
): SessionStateParticipant {
  return {
    id,
    displayName,
    color: '#e4572e',
    emoji: null,
    role: id === RAMI ? 'host' : 'guest',
    status: 'active',
    isReady: false,
    locale: 'en',
    joinedAt: '2026-12-24T17:00:00.000Z',
    addedByStaff: false,
    online: true,
    ...overrides,
  };
}

function item(id: string, overrides: Partial<SessionItemView> = {}): SessionItemView {
  return {
    id,
    participantId: RAMI,
    menuItemId: uuidv7(),
    variantId: null,
    quantity: 1,
    optionIds: [],
    removedIngredientIds: [],
    note: null,
    unitPriceMinor: 600,
    optionsPriceMinor: 0,
    lineTotalMinor: 600,
    name: { en: 'Hummus', ar: 'حمص' },
    variantName: null,
    optionsSnapshot: [],
    removedIngredients: [],
    status: 'accepted',
    roundId: null,
    shares: [],
    flags: [],
    priceChangedFromMinor: null,
    rejectionReason: null,
    voidedReason: null,
    ...overrides,
  };
}

function state(overrides: Partial<SessionState> = {}): SessionState {
  const { billRequestedAt: _, ...session } = bill(7).session;
  return {
    session,
    me: { participantId: NOUR },
    participants: [person(RAMI, 'Rami'), person(NOUR, 'Nour'), person(LINA, 'Lina')],
    items: [],
    rounds: [],
    waiterCalls: [],
    billSummary: null,
    ...overrides,
  };
}

describe('the bill’s calls', () => {
  function phone(answer: () => Response | Promise<Response>) {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(answer()));
    let keys = 0;
    const calls = billCalls({
      apiUrl: API,
      sessionId: SESSION,
      fetchImpl,
      newKey: () => {
        keys += 1;
        return `key-${String(keys)}`;
      },
    });
    const sent = () =>
      fetchImpl.mock.calls.map(([url, init]) => ({
        url: (url as string).replace(`${API}/v1/public/sessions/${SESSION}/`, ''),
        method: init?.method,
        key: new Headers(init?.headers).get('idempotency-key'),
        body: init?.body === undefined ? null : (JSON.parse(init.body as string) as unknown),
      }));
    return { calls, fetchImpl, sent };
  }

  it('asks each route as the API takes it, a change with a key of its own', async () => {
    const { calls, fetchImpl, sent } = phone(() => Response.json(bill(8)));
    await expect(calls.read()).resolves.toEqual(ok(bill(8)));
    await calls.ask();
    await calls.split('equal', true);
    await calls.split('by_person', true);
    await calls.payFor([NOUR, LINA], 'whish');
    await calls.takeNoteBack();
    expect(sent()).toEqual([
      { url: 'bill', method: 'GET', key: null, body: null },
      { url: 'bill-request', method: 'POST', key: 'key-1', body: {} },
      {
        url: 'split-mode',
        method: 'PUT',
        key: 'key-2',
        body: { mode: 'equal', includeEveryone: true },
      },
      { url: 'split-mode', method: 'PUT', key: 'key-3', body: { mode: 'by_person' } },
      {
        url: 'payment-notes',
        method: 'POST',
        key: 'key-4',
        body: { payForParticipantIds: [NOUR, LINA], methodHint: 'whish' },
      },
      { url: 'payment-notes/mine', method: 'DELETE', key: 'key-5', body: null },
    ]);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init).toMatchObject({ credentials: 'include', cache: 'no-store' });
    }
  });

  it('says why something did not go through', async () => {
    const refused = async (status: number, code: string, headers: HeadersInit = {}) => {
      const { calls } = phone(() => Response.json({ code }, { status, headers }));
      return calls.ask();
    };
    const failure = (problem: string, retryAfter = 0) => ({ ok: false, problem, retryAfter });
    expect(await refused(409, 'NOTHING_TO_BILL')).toEqual(failure('NOTHING_TO_BILL'));
    expect(await refused(409, 'SPLIT_LOCKED')).toEqual(failure('SPLIT_LOCKED'));
    expect(await refused(403, 'HOST_ONLY')).toEqual(failure('HOST_ONLY'));
    expect(await refused(409, 'BILL_PERSON_INVALID')).toEqual(failure('BILL_PERSON_INVALID'));
    expect(await refused(403, 'PARTICIPANT_NOT_ACTIVE')).toEqual(failure('NOT_AT_TABLE'));
    expect(await refused(410, 'SESSION_CLOSED')).toEqual(failure('NOT_AT_TABLE'));
    expect(await refused(429, 'RATE_LIMITED', { 'retry-after': '42' })).toEqual(
      failure('RATE_LIMITED', 42),
    );
    expect(await refused(429, 'RATE_LIMITED')).toEqual(failure('RATE_LIMITED', 60));
    expect(await refused(500, 'INTERNAL')).toEqual(failure('FAILED'));

    const offline = phone(() => Promise.reject(new Error('offline')));
    expect(await offline.calls.read()).toEqual(failure('OFFLINE'));
    const garbled = phone(() => Response.json({ people: 'none' }));
    expect(await garbled.calls.read()).toEqual(failure('FAILED'));
    const notJson = phone(() => new Response('<html>', { status: 502 }));
    expect(await notJson.calls.read()).toEqual(failure('FAILED'));
  });
});

describe('TableBillStore', () => {
  /** A store whose reads and timers the test lets go one at a time. */
  function setup() {
    const answers: ((answer: BillAnswer) => void)[] = [];
    const waits: { run: () => void; ms: number }[] = [];
    const read = vi.fn(
      () =>
        new Promise<BillAnswer>((resolve) => {
          answers.push(resolve);
        }),
    );
    const store = new TableBillStore(read, {
      set: (run, ms) => {
        const wait = { run, ms };
        waits.push(wait);
        return wait;
      },
      clear: (timer) => {
        const index = waits.indexOf(timer as (typeof waits)[number]);
        if (index !== -1) waits.splice(index, 1);
      },
    });
    return {
      store,
      read,
      waits,
      /** The waiting timer goes off. */
      tick: () => {
        waits.shift()?.run();
      },
      answer: async (answer: BillAnswer) => {
        answers.shift()?.(answer);
        await Promise.resolve();
        await Promise.resolve();
      },
    };
  }

  it('reads once for a burst of events, and again only when the table moved on', async () => {
    const { store, read, waits, tick, answer } = setup();
    store.follow(5, RAMI);
    store.follow(6, RAMI);
    store.follow(6, RAMI);
    expect(waits.map((wait) => wait.ms)).toEqual([BILL_READ_WAIT_MS]);
    tick();
    expect(read).toHaveBeenCalledTimes(1);
    await answer(ok(bill(6)));
    expect(store.get().bill?.session.version).toBe(6);
    // The bill held is as new as the table: opening the tab again reads nothing.
    store.rest();
    store.follow(6, RAMI);
    expect(waits).toEqual([]);
    store.follow(7, RAMI);
    tick();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads again when the table moved on while a read was on its way', async () => {
    const { store, read, waits, tick, answer } = setup();
    store.follow(5, RAMI);
    tick();
    store.follow(9, RAMI);
    expect(waits).toEqual([]);
    await answer(ok(bill(5)));
    expect(waits).toHaveLength(1);
    tick();
    await answer(ok(bill(9)));
    expect(read).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([]);
    expect(store.get().bill?.session.version).toBe(9);
  });

  it('takes a change’s own answer, never an older one, and then needs no read', () => {
    const { store, waits } = setup();
    store.put(bill(8));
    store.put(bill(7));
    expect(store.get().bill?.session.version).toBe(8);
    store.follow(8, RAMI);
    expect(waits).toEqual([]);
  });

  it('reads nothing while the tab is closed', async () => {
    const { store, read, waits, tick, answer } = setup();
    store.follow(5, RAMI);
    store.rest();
    expect(waits).toEqual([]);
    store.follow(5, RAMI);
    tick();
    store.rest();
    store.follow(6, RAMI);
    store.rest();
    await answer(ok(bill(5)));
    expect(waits).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps the last bill when a read fails, and reads again when asked or when told to wait', async () => {
    const { store, waits, tick, answer } = setup();
    store.follow(5, RAMI);
    tick();
    await answer({ ok: false, problem: 'OFFLINE', retryAfter: 0 });
    expect(store.get()).toMatchObject({ bill: null, failure: { problem: 'OFFLINE' } });
    expect(waits).toEqual([]);
    store.refresh();
    tick();
    await answer(ok(bill(5)));
    expect(store.get()).toMatchObject({ failure: null });

    store.follow(6, RAMI);
    tick();
    await answer({ ok: false, problem: 'RATE_LIMITED', retryAfter: 12 });
    expect(store.get().bill?.session.version).toBe(5);
    expect(waits.map((wait) => wait.ms)).toEqual([12_000]);
    // Asked by hand: at once, in place of the wait.
    store.refresh();
    expect(waits.map((wait) => wait.ms)).toEqual([0]);
    tick();
    await answer(ok(bill(6)));
    expect(store.get()).toMatchObject({ failure: null, bill: { session: { version: 6 } } });
  });

  it('knows when more came on the bill after this person had paid (E9)', () => {
    const { store } = setup();
    store.follow(1, RAMI);
    store.put(bill(1, [owing(RAMI, 1500)]));
    expect(store.get().addedSincePaid).toBe(false);
    // A part payment is not that.
    store.put(bill(2, [owing(RAMI, 1500, 500)]));
    expect(store.get().addedSincePaid).toBe(false);
    store.put(bill(3, [owing(RAMI, 1500, 1500)]));
    expect(store.get().addedSincePaid).toBe(false);
    store.put(bill(4, [owing(RAMI, 2100, 1500)]));
    expect(store.get().addedSincePaid).toBe(true);
    store.put(bill(5, [owing(RAMI, 2100, 1800)]));
    expect(store.get().addedSincePaid).toBe(true);
    store.put(bill(6, [owing(RAMI, 2100, 2100)]));
    expect(store.get().addedSincePaid).toBe(false);
  });
});

describe('billSignature', () => {
  it('changes with what the bill hangs on, not with a draft', () => {
    const read = state();
    const same = billSignature(read);
    expect(billSignature(null)).toBe('');
    expect(billSignature(state({ items: [item(HUMMUS, { status: 'draft' })] }))).toBe(same);
    const moved = [
      state({ session: { ...read.session, status: 'bill_requested' } }),
      state({ session: { ...read.session, splitMode: 'equal' } }),
      state({ session: { ...read.session, lbpRateSnapshot: 89_500 } }),
      state({ participants: read.participants.slice(1) }),
      state({
        participants: [...read.participants.slice(1), person(RAMI, 'R', { status: 'left' })],
      }),
    ];
    for (const next of moved) expect(billSignature(next)).not.toBe(same);
  });
});

describe('billCards', () => {
  const read = state({
    items: [
      item(HUMMUS, {
        shares: [
          { participantId: RAMI, weight: 2 },
          { participantId: NOUR, weight: 1 },
        ],
      }),
      item(FATTOUSH),
    ],
  });
  const ramis = {
    ...owing(RAMI, 1000),
    items: [
      { itemId: HUMMUS, weight: 2, totalWeight: 3, amountMinor: 400 },
      { itemId: FATTOUSH, weight: 1, totalWeight: 1, amountMinor: 600 },
    ],
  };
  const nours = {
    ...owing(NOUR, 200),
    items: [{ itemId: HUMMUS, weight: 1, totalWeight: 3, amountMinor: 200 }],
  };

  it('puts mine first and leaves out whoever has nothing on the bill', () => {
    const cards = billCards({ people: [ramis, nours, card(LINA)] }, read);
    expect(cards.map((entry) => entry.person?.displayName)).toEqual(['Nour', 'Rami']);
    expect(cards.map((entry) => entry.isMe)).toEqual([true, false]);
    expect(cards.map((entry) => entry.status)).toEqual(['unpaid', 'unpaid']);
    expect(payablePeople(cards)).toHaveLength(2);
  });

  it('shows the part of a shared dish and none of a whole one', () => {
    const [mine, rami] = billCards({ people: [ramis, nours] }, read);
    expect(mine?.lines).toMatchObject([
      { itemId: HUMMUS, part: '⅓', amountMinor: 200, item: { name: { en: 'Hummus' } } },
    ]);
    expect(rami?.lines.map((line) => line.part)).toEqual(['⅔', null]);
  });

  it('keeps my card with nothing on it, without a status', () => {
    const cards = billCards({ people: [card(RAMI), card(NOUR)] }, read);
    expect(cards.map(({ isMe, status, lines }) => ({ isMe, status, lines }))).toEqual([
      { isMe: true, status: null, lines: [] },
    ]);
    expect(payablePeople(cards)).toEqual([]);
  });

  it('shows someone who only pays a part, and someone the table no longer lists', () => {
    const stranger = uuidv7();
    const unknown = {
      ...owing(stranger, 300),
      items: [{ itemId: uuidv7(), weight: 1, totalWeight: 1, amountMinor: 300 }],
    };
    const cards = billCards({ people: [nours, owing(LINA, 500), unknown] }, read);
    expect(cards).toHaveLength(3);
    expect(cards[1]).toMatchObject({ lines: [], status: 'unpaid' });
    expect(cards[2]).toMatchObject({ person: null, lines: [{ item: null }] });
  });
});

describe('what the tab says around the cards', () => {
  it('counts the dishes that are not on the bill yet', () => {
    const items = [
      item(uuidv7(), { status: 'draft', quantity: 2 }),
      item(uuidv7(), { status: 'draft' }),
      item(uuidv7(), { status: 'pending_approval' }),
      item(uuidv7(), { status: 'served' }),
      item(uuidv7(), { status: 'rejected' }),
    ];
    expect(notOnBillYet({ items })).toEqual({ drafts: 3, waiting: 1 });
  });

  it('shows the server’s amounts in both currencies, and what the chosen owe at the bill’s rate', () => {
    const read = bill(3, [
      { ...owing(RAMI, 1504), secondary: { currency: 'LBP', minor: 1_345_000 } },
      owing(NOUR, 1779),
    ]);
    const money = billMoney(read, 'en');
    expect(money.base(-125)).toBe('-$1.25');
    expect(money.both(read.people[0]!)).toEqual({ primary: '$15.04', secondary: '1,345,000 LBP' });
    expect(money.both({ totalMinor: 100, secondary: null })).toEqual({
      primary: '$1.00',
      secondary: null,
    });
    // $32.83 is 2,938,285 LBP: rounded once, not the two people's rounded amounts added up.
    expect(money.dueOf(billCards(read, state()))).toEqual({
      primary: '$32.83',
      secondary: '2,940,000 LBP',
    });
    expect(money.dueOf([]).primary).toBe('$0.00');
  });

  it('writes a percentage with no more digits than it needs', () => {
    expect([1_000, 1_250, 1_105, 5, 0].map(percentText)).toEqual([
      '10%',
      '12.5%',
      '11.05%',
      '0.05%',
      '0%',
    ]);
  });
});

describe('the call sheet’s “Request the bill”', () => {
  it('opens the table’s bill at a table that orders, and calls staff elsewhere', () => {
    const calls = new CallStore();
    expect(calls.showBill()).toBe(false);
    const open = vi.fn();
    const withdraw = calls.offerBill(open);
    expect(calls.showBill()).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    withdraw();
    expect(calls.showBill()).toBe(false);
    // A newer offer is not taken back by an older one.
    const older = calls.offerBill(vi.fn());
    calls.offerBill(open);
    older();
    expect(calls.showBill()).toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
  });
});
