import { describe, expect, it } from 'vitest';

import {
  applyDiscountBodySchema,
  closeSessionBodySchema,
  staffSetSplitModeBodySchema,
} from '@radd/shared';

import {
  type BillDiscount,
  billPowers,
  billReason,
  type DiscountDraft,
  discountTargets,
  newDiscount,
  newSplit,
  readClose,
  readDiscount,
  readSplit,
  type SplitDraft,
} from './bill-changes';
import { type StaffBill, type StaffBillPerson } from './table-bill';

const ID = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const RAMI = ID(1);
const NOUR = ID(2);
const KARIM = ID(3);
const FALAFEL = ID(10);
const HUMMUS = ID(11);

const card = (participantId: string, itemsMinor: number, totalMinor: number): StaffBillPerson => ({
  participantId,
  items: [],
  itemsMinor,
  discountMinor: 0,
  subtotalMinor: itemsMinor,
  serviceMinor: totalMinor - itemsMinor,
  taxMinor: 0,
  ownTotalMinor: totalMinor,
  totalMinor,
  secondary: null,
  paidMinor: 0,
  dueMinor: totalMinor,
  overpaidMinor: 0,
  status: 'unpaid',
  coveredByIds: [],
});

const BY_PERSON: StaffBill['split'] = {
  chosen: 'by_person',
  inForce: 'by_person',
  includeEveryone: false,
  customAmounts: null,
  customLeftMinor: null,
  changeable: true,
};

/** Rami had a falafel ($5.50), Nour a hummus ($6.00), Karim nothing; 10 % service. */
const BILL = {
  money: {
    currency: 'USD',
    showSecondary: true,
    lbpRate: 89_500,
    rateLocked: false,
    lbpRoundingStep: 5_000,
    lbpRoundingMode: 'nearest',
    serviceBps: 1_000,
    taxBps: 0,
    taxInclusive: true,
  } satisfies StaffBill['money'],
  split: BY_PERSON,
  lines: [
    { itemId: FALAFEL, grossMinor: 550, discountMinor: 0, netMinor: 550 },
    { itemId: HUMMUS, grossMinor: 600, discountMinor: 0, netMinor: 600 },
  ],
  people: [card(RAMI, 550, 605), card(NOUR, 600, 660), card(KARIM, 0, 0)],
  totals: {
    itemsMinor: 1_150,
    discountMinor: 0,
    subtotalMinor: 1_150,
    serviceMinor: 115,
    taxMinor: 0,
    totalMinor: 1_265,
    secondary: null,
    secondaryRoundingDifferenceMinor: null,
    paidMinor: 0,
    dueMinor: 1_265,
    overpaidMinor: 0,
  },
  staff: { payments: [], discounts: [] as BillDiscount[] },
};

describe('who may change a bill (P5-T03.c)', () => {
  it('gives discounts and voids to owners and managers alone, never to a tablet’s PIN', () => {
    const both = { discount: true, voidPayment: true, forceClose: true };
    const none = { discount: false, voidPayment: false, forceClose: false };
    expect(billPowers({ role: 'owner', pinSession: false })).toEqual(both);
    expect(billPowers({ role: 'manager', pinSession: false })).toEqual(both);
    expect(billPowers({ role: 'manager', pinSession: true })).toEqual(none);
    expect(billPowers({ role: 'staff', pinSession: false })).toEqual(none);
    expect(billPowers({ role: 'staff', pinSession: true })).toEqual(none);
    expect(billPowers({ role: 'kitchen', pinSession: false })).toEqual(none);
    expect(billPowers(null)).toEqual(none);
  });

  it('takes a reason in a few words, and nothing for none', () => {
    expect(billReason('  a long wait ')).toBe('a long wait');
    expect(billReason('   ')).toBeNull();
    expect(billReason('x'.repeat(141))).toBeNull();
  });
});

describe('closing the table (P5-T04.a, ADR-073)', () => {
  const waiter = { forceClose: false };
  const manager = { forceClose: true };
  const bill = (rami: Partial<StaffBillPerson>, nour: Partial<StaffBillPerson> = {}) => ({
    people: [
      { ...card(RAMI, 550, 605), dueMinor: 0, ...rami },
      { ...card(NOUR, 600, 660), dueMinor: 0, ...nour },
    ],
  });

  it('takes nothing more once everybody’s part is paid', () => {
    for (const powers of [waiter, manager]) {
      expect(readClose(bill({}), '', powers)).toEqual({
        owing: [],
        toReturn: [],
        needsReason: false,
        body: {},
      });
    }
  });

  it('names who still owes, and only a manager closes it, with a reason', () => {
    const owed = bill({ dueMinor: 205 });
    expect(readClose(owed, 'They left', waiter)).toMatchObject({
      owing: [{ participantId: RAMI, amountMinor: 205 }],
      needsReason: true,
      body: null,
    });
    expect(readClose(owed, '  ', manager).body).toBeNull();
    expect(readClose(owed, ' They left ', manager).body).toEqual({
      force: true,
      reason: 'They left',
    });
  });

  it('says that money paid too much was given back, also when someone else still owes', () => {
    const back = { overpaidMinor: 400 };
    expect(readClose(bill({}, back), '', waiter)).toMatchObject({
      toReturn: [{ participantId: NOUR, amountMinor: 400 }],
      body: { overpaidReturned: true },
    });
    const both = readClose(bill({ dueMinor: 205 }, back), 'They left', manager).body;
    expect(both).toEqual({ force: true, reason: 'They left', overpaidReturned: true });
    expect(closeSessionBodySchema.safeParse(both).success).toBe(true);
  });
});

describe('a discount as a manager types it', () => {
  const draft = (changes: Partial<DiscountDraft> = {}): DiscountDraft => ({
    ...newDiscount('item', FALAFEL),
    value: '20',
    reason: 'a long wait',
    ...changes,
  });

  it('is for a dish, a person who had something, or the whole bill', () => {
    expect(discountTargets(BILL, 'item')).toEqual([FALAFEL, HUMMUS]);
    expect(discountTargets(BILL, 'participant')).toEqual([RAMI, NOUR]);
    expect(discountTargets(BILL, 'bill')).toEqual([]);
    const bodies = [
      draft(),
      draft({ scope: 'participant', targetId: NOUR, type: 'amount', value: '2.5' }),
      draft({ scope: 'bill', targetId: null, value: '١٢٫٥' }),
    ].map((entry) => readDiscount(BILL, entry).body);
    expect(bodies).toEqual([
      { scope: 'item', targetId: FALAFEL, type: 'percent', value: 2_000, reason: 'a long wait' },
      { scope: 'participant', targetId: NOUR, type: 'amount', value: 250, reason: 'a long wait' },
      { scope: 'bill', targetId: null, type: 'percent', value: 1_250, reason: 'a long wait' },
    ]);
    for (const body of bodies) expect(applyDiscountBodySchema.safeParse(body).success).toBe(true);
  });

  it('says what is missing or wrong, and sends nothing until it is right', () => {
    const read = (changes: Partial<DiscountDraft>) => {
      const { problem, body } = readDiscount(BILL, draft(changes));
      return [problem, body !== null];
    };
    expect(read({ value: '' })).toEqual(['missing', false]);
    expect(read({ value: '0' })).toEqual(['missing', false]);
    expect(read({ value: 'ten' })).toEqual(['invalid', false]);
    expect(read({ value: '100' })).toEqual([null, true]);
    expect(read({ value: '100.5' })).toEqual(['over', false]);
    expect(readDiscount(BILL, draft({ reason: ' ' }))).toMatchObject({
      reasonMissing: true,
      body: null,
    });
    // Nobody chosen, or a dish that was voided meanwhile.
    for (const targetId of [null, ID(12)]) {
      expect(readDiscount(BILL, draft({ targetId }))).toMatchObject({
        targetMissing: true,
        body: null,
      });
    }
  });

  it('never takes off more than it costs', () => {
    const amount = (value: string, changes: Partial<DiscountDraft> = {}) =>
      readDiscount(BILL, draft({ type: 'amount', value, ...changes }));
    expect(amount('5.50').problem).toBeNull();
    expect(amount('5.51')).toMatchObject({ problem: 'over', costMinor: 550, body: null });
    expect(amount('6', { scope: 'participant', targetId: NOUR }).problem).toBeNull();
    expect(amount('11.51', { scope: 'bill', targetId: null })).toMatchObject({
      problem: 'over',
      costMinor: 1_150,
    });
  });

  it('shows what is already taken off the same thing', () => {
    const given = (n: number, changes: Partial<BillDiscount>): BillDiscount => ({
      id: ID(n),
      scope: 'item',
      targetId: FALAFEL,
      type: 'percent',
      value: 1_000,
      reason: 'birthday',
      createdAt: '2026-12-24T10:00:00.000Z',
      ...changes,
    });
    const discounts = [
      given(20, {}),
      given(21, { targetId: HUMMUS }),
      given(22, { scope: 'bill', targetId: null }),
    ];
    const bill = { ...BILL, staff: { payments: [], discounts } };
    const already = (changes: Partial<DiscountDraft>) =>
      readDiscount(bill, draft(changes)).already.map((discount) => discount.id);
    expect(already({})).toEqual([ID(20)]);
    expect(already({ scope: 'bill', targetId: null })).toEqual([ID(22)]);
    expect(already({ scope: 'participant', targetId: RAMI })).toEqual([]);
    expect(already({ targetId: null })).toEqual([]);
  });
});

describe('how staff split the bill', () => {
  const custom = (amounts: SplitDraft['amounts'] = {}): SplitDraft => ({
    ...newSplit(BILL),
    mode: 'custom',
    amounts,
  });

  it('starts as it is now, and sends the mode alone for by person and equal', () => {
    expect(newSplit(BILL)).toEqual({ mode: 'by_person', includeEveryone: false, amounts: {} });
    expect(readSplit(BILL, newSplit(BILL)).body).toEqual({ mode: 'by_person' });
    const equal = { ...newSplit(BILL), mode: 'equal', includeEveryone: true } as const;
    expect(readSplit(BILL, equal).body).toEqual({ mode: 'equal', includeEveryone: true });
  });

  it('starts custom parts with what each person pays now, which comes to the bill', () => {
    const read = readSplit(BILL, custom());
    expect(read.parts.map((part) => part.text)).toEqual(['6.05', '6.60', '0.00']);
    expect(read.leftMinor).toBe(0);
    // Whoever pays nothing is not named.
    expect(read.body).toEqual({
      mode: 'custom',
      customAmounts: [
        { participantId: RAMI, amountMinor: 605 },
        { participantId: NOUR, amountMinor: 660 },
      ],
    });
    expect(staffSetSplitModeBodySchema.safeParse(read.body).success).toBe(true);
  });

  it('cannot be saved until nothing is left to share out', () => {
    const left = (amounts: SplitDraft['amounts']) => {
      const read = readSplit(BILL, custom(amounts));
      return [read.leftMinor, read.body !== null];
    };
    expect(left({ [RAMI]: '5' })).toEqual([105, false]);
    expect(left({ [RAMI]: '10' })).toEqual([-395, false]);
    expect(left({ [RAMI]: '5', [KARIM]: '1.05' })).toEqual([0, true]);
    // An empty part is nothing; a part that is no amount stops it all.
    expect(left({ [RAMI]: '', [NOUR]: '12.65' })).toEqual([0, true]);
    expect(left({ [RAMI]: 'x' })).toEqual([null, false]);
    expect(readSplit(BILL, custom({ [RAMI]: 'x' })).parts[0]).toMatchObject({
      text: 'x',
      invalid: true,
    });
    const nothing = {
      ...BILL,
      people: [card(KARIM, 0, 0)],
      totals: { ...BILL.totals, totalMinor: 0 },
    };
    expect(readSplit(nothing, custom()).body).toBeNull();
  });

  it('starts from the parts staff set before the bill changed, and says what is left', () => {
    const lapsed = {
      ...BILL,
      split: {
        ...BY_PERSON,
        chosen: 'custom' as const,
        customAmounts: [
          { participantId: RAMI, amountMinor: 1_000 },
          { participantId: KARIM, amountMinor: 100 },
        ],
        customLeftMinor: 165,
      },
    };
    expect(newSplit(lapsed).mode).toBe('custom');
    const read = readSplit(lapsed, newSplit(lapsed));
    expect(read.parts.map((part) => part.amountMinor)).toEqual([1_000, 0, 100]);
    expect(read.leftMinor).toBe(lapsed.split.customLeftMinor);
    expect(read.body).toBeNull();
  });
});
