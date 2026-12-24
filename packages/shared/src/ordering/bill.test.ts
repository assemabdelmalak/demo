import { describe, expect, it } from 'vitest';

import { type Bill, type BillInput, computeBill } from '../billing/compute-bill.js';
import {
  applyDiscountBodySchema,
  billFor,
  billPersonSchema,
  billSummaryOf,
  owesAgain,
  paymentNoteBodySchema,
  type PaymentParts,
  recordPaymentBodySchema,
  referenceEnding,
  setSplitModeBodySchema,
  staffSetSplitModeBodySchema,
  storedPaymentMethod,
  voidPaymentBodySchema,
  withoutBillCard,
} from './bill.js';

const id = (n: number) => `01900000-0000-7000-8000-00000000000${String(n)}`;
const RAMI = id(1);
const NOUR = id(2);
const KARIM = id(3);
const GRILL = id(4);
const HUMMUS = id(5);

const input = (overrides: Partial<BillInput> = {}): BillInput => ({
  currency: 'USD',
  participants: [
    { id: RAMI, joinedAt: '2026-12-24T18:00:00.000Z', status: 'active' },
    { id: NOUR, joinedAt: '2026-12-24T18:01:00.000Z', status: 'active' },
    { id: KARIM, joinedAt: '2026-12-24T18:02:00.000Z', status: 'active' },
  ],
  items: [
    { id: GRILL, ownerId: RAMI, lineTotalMinor: 1_500, status: 'served' },
    { id: HUMMUS, ownerId: NOUR, lineTotalMinor: 500, status: 'accepted' },
  ],
  discounts: [],
  serviceBps: 0,
  taxBps: 1_100,
  taxInclusive: true,
  taxAppliesToService: true,
  secondary: { rate: 89_500, step: 5_000, mode: 'nearest' },
  splitMode: 'by_person',
  includeEveryone: false,
  customAmounts: null,
  payments: [
    {
      id: id(6),
      payerId: RAMI,
      allocations: [{ participantId: NOUR, amountMinor: 500 }],
      voided: false,
    },
  ],
  ...overrides,
});
const bill = (overrides?: Partial<BillInput>): Bill => computeBill(input(overrides));

describe('billSummaryOf (ADR-070)', () => {
  it('gives the table its totals, and one person only their own', () => {
    expect(billSummaryOf(bill())).toEqual({
      totalMinor: 2_000,
      paidMinor: 500,
      dueMinor: 1_500,
      currency: 'USD',
    });
    expect(billSummaryOf(bill(), NOUR)).toEqual({
      totalMinor: 500,
      paidMinor: 500,
      dueMinor: 0,
      currency: 'USD',
    });
  });

  it('is null while nothing is on the bill, or on that person’s card', () => {
    expect(billSummaryOf(bill({ items: [], payments: [] }))).toBeNull();
    expect(billSummaryOf(bill(), KARIM)).toBeNull();
    expect(billSummaryOf(bill(), id(9))).toBeNull();
    // Every dish voided after a payment: staff owe it back, so it is still shown.
    expect(billSummaryOf(bill({ items: [] }))).toMatchObject({ totalMinor: 0, paidMinor: 500 });
  });
});

describe('billFor (ADR-067, ADR-070)', () => {
  it('gives the whole bill to a table that orders together, and to staff', () => {
    const whole = bill();
    const { lines, people, totals } = billFor(whole);
    expect(lines).toEqual(whole.lines);
    expect(people).toEqual(whole.people);
    expect(totals).toMatchObject({ totalMinor: 2_000, dueMinor: 1_500 });
    expect(totals).not.toHaveProperty('people');
    for (const person of people) expect(billPersonSchema.parse(person)).toEqual(person);
  });

  it('gives a phone on its own only its card and lines, and names nobody else', () => {
    const mine = billFor(bill(), NOUR);
    expect(mine.totals).toBeNull();
    expect(mine.lines.map((line) => line.itemId)).toEqual([HUMMUS]);
    expect(mine.people).toHaveLength(1);
    expect(mine.people[0]).toMatchObject({
      participantId: NOUR,
      status: 'covered_by',
      coveredByIds: [],
    });
    const sent = JSON.stringify(mine);
    expect(sent).not.toContain(RAMI);
    expect(sent).not.toContain(GRILL);
    expect(billFor(bill(), id(9))).toEqual({ lines: [], people: [], totals: null });
  });
});

describe('who a split or a note can name', () => {
  it('finds the people with no card on the bill', () => {
    expect(withoutBillCard(bill(), [RAMI, KARIM, id(9)])).toEqual([id(9)]);
    const left = bill({
      participants: input().participants.map((person) =>
        person.id === KARIM ? { ...person, status: 'left' } : person,
      ),
    });
    expect(withoutBillCard(left, [KARIM])).toEqual([KARIM]);
  });
});

describe('owesAgain (E9, P5-T03.a, ADR-072)', () => {
  /** What was paid for Nour, in order: how much, and what they were asked for then. */
  const paid = (...parts: { amount: number; asked: number; voided?: boolean }[]) => {
    const payments = parts.map(({ amount, asked, voided = false }, index) => ({
      id: id(index + 1),
      payerId: null,
      recordedAt: new Date(Date.UTC(2026, 11, 24, 20, index)),
      voidedAt: voided ? new Date(Date.UTC(2026, 11, 24, 21)) : null,
      voided,
      allocations: [{ participantId: NOUR, amountMinor: amount, partMinor: asked }],
    }));
    return owesAgain(bill({ payments }), payments satisfies PaymentParts[]);
  };

  it('names who had paid their part before more came on the bill', () => {
    // Nour's part is $5.00 now.
    expect(paid({ amount: 400, asked: 400 })).toEqual([NOUR]);
    expect(paid({ amount: 100, asked: 400 }, { amount: 300, asked: 400 })).toEqual([NOUR]);
  });

  it('names nobody who paid all of it, a part of it, or whose payment was voided', () => {
    expect(paid({ amount: 500, asked: 500 })).toEqual([]);
    expect(paid({ amount: 300, asked: 500 })).toEqual([]);
    expect(paid({ amount: 400, asked: 400, voided: true })).toEqual([]);
    // The first of two payments voided: the second alone never settled their part.
    expect(paid({ amount: 100, asked: 400, voided: true }, { amount: 300, asked: 400 })).toEqual(
      [],
    );
    // They paid a part of what came later too: only what is left matters now.
    expect(paid({ amount: 300, asked: 300 }, { amount: 100, asked: 500 })).toEqual([]);
  });

  it('says nothing of a payment that does not hold what was asked for', () => {
    const [payment] = input().payments;
    if (!payment) throw new Error('no payment');
    const bare = { ...payment, recordedAt: new Date(), voidedAt: null };
    expect(owesAgain(bill({ serviceBps: 1_000 }), [bare])).toEqual([]);
  });
});

describe('payments and discounts (P5-T03.a, ADR-072)', () => {
  const pays = (body: Record<string, unknown>) =>
    recordPaymentBodySchema.safeParse({
      method: 'card',
      allocations: [{ participantId: RAMI, amountMinor: 1_500 }],
      ...body,
    }).success;
  const twenty = { currency: 'USD', amount: 2_000 };

  it('takes cash with what was handed over, and nothing of the kind otherwise', () => {
    expect(pays({})).toBe(true);
    expect(pays({ externalReference: ' WHISH-1 ', method: 'whish', tipMinor: 100 })).toBe(true);
    expect(pays({ method: 'cash', tendered: [twenty] })).toBe(true);
    expect(
      pays({
        method: 'cash',
        tendered: [twenty, { currency: 'LBP', amount: 100_000 }],
        changeGiven: [{ currency: 'LBP', amount: 500_000 }],
        payerParticipantId: NOUR,
      }),
    ).toBe(true);
    expect(pays({ method: 'cash' })).toBe(false);
    expect(pays({ method: 'cash', tendered: [] })).toBe(false);
    expect(pays({ method: 'cash', tendered: [twenty, twenty] })).toBe(false);
    expect(pays({ method: 'cash', tendered: [twenty], externalReference: 'X' })).toBe(false);
    expect(pays({ tendered: [twenty] })).toBe(false);
    expect(pays({ changeGiven: [twenty] })).toBe(false);
    // Which drawer it went to is worked out, never sent.
    expect(pays({ method: 'cash_usd', tendered: [twenty] })).toBe(false);
  });

  it('takes no card number as a card payment’s reference (security review of Phase 5, L4)', () => {
    const reference = (externalReference: string, method = 'card') =>
      pays({ externalReference, method });
    // Test numbers the card companies publish.
    for (const number of [
      '4111111111111111',
      '4111 1111 1111 1111',
      'Visa 5555-5555-5555-4444',
      '378282246310005 exp 12/29',
      '4111 1111 1111 1111 12/29',
    ]) {
      expect(reference(number), number).toBe(false);
    }
    // What a slip says: an approval code, the terminal's 12 digits, the card's end.
    for (const slip of ['4821', '**** 1111', '635812004821', 'AUTH 048213', '4111111111111112']) {
      expect(reference(slip), slip).toBe(true);
    }
    // Another way to pay may number its transfers as it likes.
    expect(reference('4111111111111111', 'whish')).toBe(true);
  });

  it('takes whole amounts above 0 for each person once', () => {
    const part = (participantId: string, amountMinor: number) => ({ participantId, amountMinor });
    expect(pays({ allocations: [part(RAMI, 1), part(NOUR, 2)] })).toBe(true);
    expect(pays({ allocations: [] })).toBe(false);
    expect(pays({ allocations: [part(RAMI, 1), part(RAMI, 2)] })).toBe(false);
    expect(pays({ allocations: [part(RAMI, 0)] })).toBe(false);
    expect(pays({ allocations: [part(RAMI, 1.5)] })).toBe(false);
    expect(pays({ tipMinor: -1 })).toBe(false);
    // Together more than an amount the database holds.
    expect(pays({ allocations: [part(RAMI, 2_000_000_000)], tipMinor: 2_000_000_000 })).toBe(false);
  });

  it('counts cash under dollars once there are any in it', () => {
    expect(storedPaymentMethod('cash', [{ currency: 'LBP' }])).toBe('cash_lbp');
    expect(storedPaymentMethod('cash', [{ currency: 'LBP' }, { currency: 'USD' }])).toBe(
      'cash_usd',
    );
    expect(storedPaymentMethod('omt', [])).toBe('omt');
  });

  it('shows the end of a reference only', () => {
    expect(referenceEnding('WHISH-998877')).toBe('8877');
    expect(referenceEnding('8877')).toBe('');
    expect(referenceEnding(null)).toBeNull();
  });

  it('takes a discount on a dish, a person or the bill, always with a reason', () => {
    const off = (body: Record<string, unknown>) =>
      applyDiscountBodySchema.safeParse({
        scope: 'bill',
        type: 'percent',
        value: 1_000,
        reason: 'Regulars',
        ...body,
      }).success;
    expect(off({})).toBe(true);
    expect(off({ scope: 'item', targetId: HUMMUS, type: 'amount', value: 20_000 })).toBe(true);
    expect(off({ scope: 'participant', targetId: RAMI })).toBe(true);
    expect(off({ targetId: RAMI })).toBe(false);
    expect(off({ scope: 'item' })).toBe(false);
    expect(off({ value: 10_001 })).toBe(false);
    expect(off({ value: 0 })).toBe(false);
    expect(off({ reason: '  ' })).toBe(false);
    expect(voidPaymentBodySchema.safeParse({}).success).toBe(false);
    expect(voidPaymentBodySchema.parse({ reason: ' Wrong table ' })).toEqual({
      reason: 'Wrong table',
    });
  });
});

describe('the requests', () => {
  const amount = (participantId: string, amountMinor: number) => ({ participantId, amountMinor });

  it('lets the host choose by person or equal, never custom amounts', () => {
    expect(setSplitModeBodySchema.safeParse({ mode: 'equal', includeEveryone: true }).success).toBe(
      true,
    );
    expect(setSplitModeBodySchema.safeParse({ mode: 'custom' }).success).toBe(false);
    expect(
      setSplitModeBodySchema.safeParse({ mode: 'equal', customAmounts: [amount(RAMI, 1)] }).success,
    ).toBe(false);
  });

  it('takes amounts from staff with a custom split and only with it, each person once', () => {
    const ok = (body: unknown) => staffSetSplitModeBodySchema.safeParse(body).success;
    expect(ok({ mode: 'by_person' })).toBe(true);
    expect(ok({ mode: 'custom', customAmounts: [amount(RAMI, 1_500), amount(NOUR, 0)] })).toBe(
      true,
    );
    expect(ok({ mode: 'custom' })).toBe(false);
    expect(ok({ mode: 'custom', customAmounts: [] })).toBe(false);
    expect(ok({ mode: 'equal', customAmounts: [amount(RAMI, 1)] })).toBe(false);
    expect(ok({ mode: 'custom', customAmounts: [amount(RAMI, 1), amount(RAMI, 2)] })).toBe(false);
    expect(ok({ mode: 'custom', customAmounts: [amount(RAMI, -1)] })).toBe(false);
    expect(ok({ mode: 'custom', customAmounts: [amount(RAMI, 1.5)] })).toBe(false);
  });

  it('takes a note for 1 to 20 people, each once, with a known way to pay or none', () => {
    const ok = (body: unknown) => paymentNoteBodySchema.safeParse(body).success;
    expect(ok({ payForParticipantIds: [NOUR] })).toBe(true);
    expect(ok({ payForParticipantIds: [NOUR, RAMI], methodHint: 'whish' })).toBe(true);
    expect(ok({ payForParticipantIds: [NOUR], methodHint: null })).toBe(true);
    expect(ok({ payForParticipantIds: [] })).toBe(false);
    expect(ok({ payForParticipantIds: [NOUR, NOUR] })).toBe(false);
    expect(ok({ payForParticipantIds: [NOUR], methodHint: 'bitcoin' })).toBe(false);
    expect(ok({ payForParticipantIds: [NOUR], amountMinor: 500 })).toBe(false);
  });
});
