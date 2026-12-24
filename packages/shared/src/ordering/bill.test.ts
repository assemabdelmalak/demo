import { describe, expect, it } from 'vitest';

import { type Bill, type BillInput, computeBill } from '../billing/compute-bill.js';
import {
  billFor,
  billPersonSchema,
  billSummaryOf,
  paymentNoteBodySchema,
  setSplitModeBodySchema,
  staffSetSplitModeBodySchema,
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
