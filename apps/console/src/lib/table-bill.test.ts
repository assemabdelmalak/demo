import { describe, expect, it } from 'vitest';

import { recordPaymentBodySchema } from '@radd/shared';

import {
  type BillNote,
  billPrintUrl,
  billStatusTone,
  cashText,
  choiceOf,
  draftForAll,
  draftForPerson,
  draftFromNote,
  exactCash,
  keepAsTip,
  owing,
  type PaymentDraft,
  readPayment,
  type StaffBill,
  staffBillCards,
  type StaffBillPerson,
  togglePerson,
} from './table-bill';
import { type DetailLine, type DetailPerson } from './table-detail';

const ID = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const RAMI = ID(1);
const NOUR = ID(2);
const KARIM = ID(3);

function card(
  participantId: string,
  dueMinor: number,
  changes: Partial<StaffBillPerson> = {},
): StaffBillPerson {
  return {
    participantId,
    items: [],
    itemsMinor: dueMinor,
    discountMinor: 0,
    subtotalMinor: dueMinor,
    serviceMinor: 0,
    taxMinor: 0,
    ownTotalMinor: dueMinor,
    totalMinor: dueMinor,
    secondary: null,
    paidMinor: 0,
    dueMinor,
    overpaidMinor: 0,
    status: 'unpaid',
    coveredByIds: [],
    ...changes,
  };
}

const NOTE: BillNote = {
  id: ID(90),
  payerParticipantId: RAMI,
  forParticipantIds: [RAMI, NOUR],
  methodHint: 'whish',
  createdAt: '2026-12-24T10:00:00.000Z',
};

const MONEY: StaffBill['money'] = {
  currency: 'USD',
  showSecondary: true,
  lbpRate: 89_500,
  rateLocked: true,
  lbpRoundingStep: 5_000,
  lbpRoundingMode: 'nearest',
  serviceBps: 1_000,
  taxBps: 1_100,
  taxInclusive: true,
};

/** GROUP_ORDERING §7.5: Rami $15.04, Nour $17.79, Karim $21.62. */
const BILL = {
  money: MONEY,
  people: [card(RAMI, 1_504), card(NOUR, 1_779), card(KARIM, 2_162)],
  notes: [] as BillNote[],
  owesAgainIds: [] as string[],
};

const draft = (changes: Partial<PaymentDraft> = {}): PaymentDraft => ({
  ...draftFromNote(BILL, { ...NOTE, methodHint: null }),
  ...changes,
});

describe('the staff bill’s cards (P5-T03.b)', () => {
  it('shows people with something on the bill, with their dishes and parts', () => {
    const hummus = { id: ID(10), name: { en: 'Hummus' } } as unknown as DetailLine;
    const rami = { id: RAMI, displayName: 'Rami' } as unknown as DetailPerson;
    const items = [
      { itemId: ID(10), weight: 1, totalWeight: 2, amountMinor: 301 },
      { itemId: ID(11), weight: 1, totalWeight: 1, amountMinor: 1_203 },
    ];
    const cards = staffBillCards(
      {
        people: [
          card(RAMI, 1_504, { items }),
          card(NOUR, 0),
          card(KARIM, 200, { paidMinor: 800, totalMinor: 1_000, status: 'partial' }),
        ],
        owesAgainIds: [KARIM],
      },
      { participants: [rami], items: [hummus] },
    );
    expect(cards.map((entry) => entry.card.participantId)).toEqual([RAMI, KARIM]);
    expect(cards[0]).toMatchObject({ person: rami, status: 'unpaid', owesAgain: false });
    expect(cards[0]?.lines).toEqual([
      { itemId: ID(10), item: hummus, part: '½', amountMinor: 301 },
      // The bill is a moment ahead of the detail.
      { itemId: ID(11), item: null, part: null, amountMinor: 1_203 },
    ]);
    expect(cards[1]).toMatchObject({ person: null, status: 'partial', owesAgain: true });
    expect(billStatusTone('partial')).toBe('waiting');
  });
});

describe('whom a payment starts with', () => {
  it('starts a note’s payment with its people who still owe, its payer and its way to pay', () => {
    const paid = { people: [card(RAMI, 0, { paidMinor: 1_504 }), card(NOUR, 1_779)] };
    expect(draftFromNote(paid, NOTE)).toMatchObject({
      people: { [NOUR]: null },
      payerId: RAMI,
      method: 'whish',
    });
    expect(choiceOf('cash_lbp')).toBe('cash');
    expect(choiceOf('cash_usd')).toBe('cash');
    expect(choiceOf('omt')).toBe('omt');
    expect(choiceOf(null)).toBe('cash');
  });

  it('starts a person’s payment with their own note, else with themselves', () => {
    expect(draftForPerson({ ...BILL, notes: [NOTE] }, RAMI).people).toEqual({
      [RAMI]: null,
      [NOUR]: null,
    });
    expect(draftForPerson({ ...BILL, notes: [NOTE] }, NOUR)).toMatchObject({
      people: { [NOUR]: null },
      payerId: NOUR,
      method: 'cash',
    });
    // Rami pays for Nour alone: Rami's own card is not in that note.
    const forNour = { ...NOTE, forParticipantIds: [NOUR] };
    expect(draftForPerson({ ...BILL, notes: [forNour] }, RAMI).people).toEqual({ [RAMI]: null });
  });

  it('starts the table’s payment with everyone who owes, and names a payer only when one is left', () => {
    expect(Object.keys(draftForAll(BILL).people)).toEqual([RAMI, NOUR, KARIM]);
    expect(draftForAll(BILL).payerId).toBeNull();
    const last = { people: [card(RAMI, 0), card(NOUR, 1_779)] };
    expect(draftForAll(last)).toMatchObject({ people: { [NOUR]: null }, payerId: NOUR });
    expect(owing(last).map((entry) => entry.participantId)).toEqual([NOUR]);
  });

  it('ticks and unticks people', () => {
    const without = togglePerson(draft(), NOUR, false);
    expect(without.people).toEqual({ [RAMI]: null });
    expect(togglePerson(without, KARIM, true).people).toEqual({ [RAMI]: null, [KARIM]: null });
  });
});

describe('a payment as staff type it', () => {
  it('fills in what each owes, and takes $40 with the change it suggests (GO §7.5)', () => {
    const typed = draft({ tendered: { USD: '40', LBP: '' } });
    const read = readPayment(BILL, typed);
    expect(read.parts.map((part) => part.text)).toEqual(['15.04', '17.79']);
    expect(read.toPayMinor).toBe(3_283);
    expect(read.cash).toMatchObject({
      state: 'right',
      changeMinor: 717,
      change: { USD: '7.00', LBP: '15000' },
      options: [
        [
          { currency: 'USD', minor: 700 },
          { currency: 'LBP', minor: 15_000 },
        ],
        [{ currency: 'LBP', minor: 640_000 }],
      ],
    });
    expect(read.body).toEqual({
      method: 'cash',
      allocations: [
        { participantId: RAMI, amountMinor: 1_504 },
        { participantId: NOUR, amountMinor: 1_779 },
      ],
      payerParticipantId: RAMI,
      tendered: [{ currency: 'USD', amount: 4_000 }],
      changeGiven: [
        { currency: 'USD', amount: 700 },
        { currency: 'LBP', amount: 15_000 },
      ],
    });
    expect(recordPaymentBodySchema.safeParse(read.body).success).toBe(true);
  });

  it('says what is wrong with the cash, and sends nothing until it is right', () => {
    const cash = (USD: string, LBP: string, change: PaymentDraft['change'] = null) => {
      const read = readPayment(BILL, draft({ tendered: { USD, LBP }, change }));
      return [read.cash?.state, read.cash?.differenceMinor, read.body !== null];
    };
    expect(cash('', '')).toEqual(['none', 3_283, false]);
    expect(cash('30', '')).toEqual(['missing', 283, false]);
    expect(cash('30', '250,000')).toEqual(['missing', 4, false]);
    // The pounds the bill shows are enough, in Arabic digits too.
    expect(cash('', '٢٩٤٠٠٠٠')).toEqual(['right', 0, true]);
    expect(cash('40', '', { USD: '7', LBP: '' })).toEqual(['kept_too_much', 17, false]);
    expect(cash('40', '', { USD: '8', LBP: '' })).toEqual(['change_too_much', 83, false]);
    expect(cash('40', '', { USD: '5', LBP: '195000' })).toEqual(['right', 0, true]);
    expect(cash('forty', '')).toEqual(['invalid', 3_283, false]);
    expect(cash('40', '', { USD: '7', LBP: '15.5' })[0]).toBe('invalid');
  });

  it('keeps all of the change as a tip, or what is over the change given', () => {
    const forty = draft({ tendered: { USD: '40', LBP: '' } });
    const all = keepAsTip(BILL, forty, []);
    expect(all).toMatchObject({ tip: '7.17', change: { USD: '', LBP: '' } });
    expect(readPayment(BILL, all).body).toMatchObject({ tipMinor: 717 });
    expect(readPayment(BILL, all).body).not.toHaveProperty('changeGiven');

    const some = keepAsTip(BILL, { ...forty, tip: '1' }, [{ currency: 'USD', minor: 500 }]);
    expect(some.tip).toBe('2.17');
    expect(readPayment(BILL, some).cash?.state).toBe('right');
    // Nothing over: nothing becomes a tip.
    expect(keepAsTip(BILL, draft({ tendered: { USD: '32.83', LBP: '' } }), []).tip).toBe('');
  });

  it('takes a tip in pounds to the closest cent, where pounds are not rounded', () => {
    const exact = { ...BILL, money: { ...MONEY, lbpRoundingStep: 0 } };
    for (const pounds of ['3000000', '2999000', '3000777', '2938286']) {
      const kept = keepAsTip(exact, draft({ tendered: { USD: '', LBP: pounds } }), []);
      expect(readPayment(exact, kept).cash?.state).toBe('right');
    }
  });

  it('pays a part of what someone owes, and never more', () => {
    const typed = (amount: string) => {
      const read = readPayment(BILL, draft({ method: 'card', people: { [NOUR]: amount } }));
      return [read.parts[0]?.problem, read.body?.allocations[0]?.amountMinor];
    };
    expect(typed('5')).toEqual([null, 500]);
    expect(typed('17.79')).toEqual([null, 1_779]);
    expect(typed('17.80')).toEqual(['over', undefined]);
    expect(typed('')).toEqual(['missing', undefined]);
    expect(typed('0')).toEqual(['missing', undefined]);
    expect(typed('x')).toEqual(['invalid', undefined]);
  });

  it('sends the tip and the reference with a card, and cash with neither reference nor card', () => {
    const typed = draft({ method: 'card', tip: '2.5', reference: '  4821 ' });
    expect(readPayment(BILL, typed)).toMatchObject({
      cash: null,
      toPayMinor: 3_533,
      body: { method: 'card', tipMinor: 250, externalReference: '4821' },
    });
    expect(readPayment(BILL, typed).body).not.toHaveProperty('tendered');
    expect(readPayment(BILL, { ...typed, reference: '  ' }).body).not.toHaveProperty(
      'externalReference',
    );
    expect(readPayment(BILL, { ...typed, tip: '-1' })).toMatchObject({
      tipInvalid: true,
      body: null,
    });
    const cash = readPayment(BILL, {
      ...typed,
      method: 'cash',
      tendered: { USD: '40', LBP: '' },
    });
    expect(cash.body).not.toHaveProperty('externalReference');
    expect(recordPaymentBodySchema.safeParse(cash.body).success).toBe(true);
  });

  it('never sends a card’s whole number as the reference (security review of Phase 5, L4)', () => {
    const typed = draft({ method: 'card', reference: '4111 1111 1111 1111' });
    expect(readPayment(BILL, typed)).toMatchObject({ referenceIsCard: true, body: null });
    expect(readPayment(BILL, { ...typed, reference: '**** 1111' })).toMatchObject({
      referenceIsCard: false,
      body: { externalReference: '**** 1111' },
    });
    // Left behind in the field when the way to pay changed: cash sends no reference.
    expect(readPayment(BILL, { ...typed, method: 'cash' }).referenceIsCard).toBe(false);
  });

  it('follows the bill: another tablet’s payment lowers an amount nobody typed, or takes the person off', () => {
    const after = {
      ...BILL,
      people: [card(RAMI, 0, { paidMinor: 1_504 }), card(NOUR, 779), card(KARIM, 2_162)],
    };
    const read = readPayment(after, draft({ method: 'card' }));
    expect(read.parts).toEqual([
      { participantId: NOUR, dueMinor: 779, text: '7.79', amountMinor: 779, problem: null },
    ]);
    const typed = draft({ method: 'card', people: { [NOUR]: '17.79' } });
    expect(readPayment(after, typed).parts[0]?.problem).toBe('over');
    const nobody = readPayment(BILL, draft({ people: {} }));
    expect(nobody).toMatchObject({ amountMinor: null, toPayMinor: null, cash: null, body: null });
  });

  it('offers the exact amount in both currencies, which is always taken', () => {
    expect(exactCash(BILL, 3_283)).toEqual([
      { currency: 'USD', minor: 3_283 },
      { currency: 'LBP', minor: 2_940_000 },
    ]);
    const pounds = {
      ...BILL,
      money: { ...MONEY, currency: 'LBP' as const },
      people: [card(RAMI, 580_000)],
    };
    const amounts = exactCash(pounds, 580_000);
    expect(amounts).toEqual([
      { currency: 'USD', minor: 648 },
      { currency: 'LBP', minor: 580_000 },
    ]);
    for (const amount of amounts) {
      const typed = draft({ people: { [RAMI]: null }, tendered: cashText([amount]) });
      expect(readPayment(pounds, typed).cash?.state).toBe('right');
    }
  });
});

describe('billPrintUrl', () => {
  it('opens the PDF at the API, or through the console for a shared tablet (ADR-026)', () => {
    const where = { apiUrl: 'https://api.radd.test', restaurantId: ID(50), sessionId: ID(60) };
    const path = `/v1/restaurants/${ID(50)}/sessions/${ID(60)}/receipt.pdf`;
    expect(billPrintUrl({ ...where, pinSession: false })).toBe(`https://api.radd.test${path}`);
    expect(billPrintUrl({ ...where, pinSession: true })).toBe(path);
  });
});
