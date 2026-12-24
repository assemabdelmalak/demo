import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type BillInput, computeBill } from '../billing/compute-bill.js';
import { receiptUrl } from '../tables.js';
import { closeSessionBodySchema } from './lifecycle.js';
import {
  type BillDocument,
  billDocumentSchema,
  RECEIPT_VALID_DAYS,
  receiptOf,
  receiptSchema,
  receiptsExpired,
} from './receipt.js';

const id = (n: number) => `01900000-0000-7000-8000-00000000000${String(n)}`;
const RAMI = id(1);
const NOUR = id(2);
const KARIM = id(3);
const GRILL = id(4);
const HUMMUS = id(5);

/** Rami's grill, a hummus Nour shares with him, Karim with nothing; Rami pays for Nour. */
function document(input: Partial<BillInput> = {}, extra: Partial<BillDocument> = {}): BillDocument {
  const bill = computeBill({
    currency: 'USD',
    participants: [
      { id: RAMI, joinedAt: '2026-12-24T18:00:00.000Z', status: 'active' },
      { id: NOUR, joinedAt: '2026-12-24T18:01:00.000Z', status: 'left' },
      { id: KARIM, joinedAt: '2026-12-24T18:02:00.000Z', status: 'active' },
    ],
    items: [
      { id: GRILL, ownerId: RAMI, lineTotalMinor: 1_500, status: 'served' },
      {
        id: HUMMUS,
        ownerId: NOUR,
        lineTotalMinor: 500,
        status: 'served',
        shares: [
          { participantId: RAMI, weight: 1 },
          { participantId: NOUR, weight: 1 },
        ],
      },
    ],
    discounts: [],
    serviceBps: 1_000,
    taxBps: 1_100,
    taxInclusive: false,
    taxAppliesToService: true,
    secondary: { rate: 89_500, step: 5_000, mode: 'nearest' },
    splitMode: 'by_person',
    includeEveryone: false,
    customAmounts: null,
    payments: [
      {
        id: id(6),
        payerId: RAMI,
        allocations: [{ participantId: NOUR, amountMinor: 305 }],
        voided: false,
      },
    ],
    ...input,
  });
  return {
    v: 1,
    sessionId: id(9),
    restaurant: { name: { en: 'Beit Tayta' }, timezone: 'Asia/Beirut' },
    table: { label: '5' },
    groupOrdering: true,
    openedAt: '2026-12-24T18:00:00.000Z',
    closedAt: null,
    lbpRate: 89_500,
    serviceBps: 1_000,
    people: [
      { id: RAMI, displayName: 'Rami' },
      { id: NOUR, displayName: 'Nour' },
      { id: KARIM, displayName: 'Karim' },
    ],
    dishes: [
      { itemId: GRILL, quantity: 1, name: { en: 'Mixed grill' }, variantName: null, options: [] },
      { itemId: HUMMUS, quantity: 2, name: { en: 'Hummus' }, variantName: null, options: [] },
    ],
    payments: [{ method: 'card', amountMinor: 305 }],
    bill,
    ...extra,
  };
}

describe('receiptOf (P5-T04.a, ADR-073)', () => {
  it('holds one person’s part, who paid for it, and nobody else’s dishes', () => {
    const receipt = receiptOf(document(), NOUR, 'en');
    expect(receipt).toMatchObject({
      displayName: 'Nour',
      closedAt: null,
      lines: [{ quantity: 2, name: { en: 'Hummus' }, weight: 1, totalWeight: 2, amountMinor: 250 }],
      itemsMinor: 250,
      subtotalMinor: 250,
      serviceMinor: 25,
      // 11 % added on top of both, as on the bill (the owner, 2026-12-24).
      taxMinor: 30,
      taxInclusive: false,
      totalMinor: 305,
      paidMinor: 305,
      dueMinor: 0,
      status: 'covered_by',
      coveredBy: ['Rami'],
    });
    expect(receiptSchema.parse(receipt)).toEqual(receipt);
    const said = JSON.stringify(receipt);
    expect(said).not.toContain('grill');
    // No ID to look anything else up with.
    expect(said).not.toContain('01900000');
  });

  it('comes to its total from its own lines, VAT inside the prices or on top (the owner)', () => {
    const input = fc.record({
      taxInclusive: fc.boolean(),
      taxAppliesToService: fc.boolean(),
      taxBps: fc.constantFrom(0, 1_100, 1_975),
      serviceBps: fc.constantFrom(0, 1_000, 1_250),
      splitMode: fc.constantFrom('by_person' as const, 'equal' as const),
      discounts: fc.subarray([
        { scope: 'item' as const, targetId: HUMMUS, type: 'percent' as const, value: 1_500 },
        { scope: 'participant' as const, targetId: RAMI, type: 'amount' as const, value: 333 },
        { scope: 'bill' as const, targetId: null, type: 'percent' as const, value: 777 },
      ]),
    });
    fc.assert(
      fc.property(input, (settings) => {
        const kept = document({ ...settings, payments: [] });
        let parts = 0;
        for (const person of [RAMI, NOUR]) {
          const receipt = receiptOf(kept, person, 'en');
          if (!receipt) throw new Error('no receipt');
          const dishes = receipt.lines.reduce((sum, line) => sum + line.amountMinor, 0);
          expect(dishes).toBe(receipt.itemsMinor);
          expect(dishes - receipt.discountMinor).toBe(receipt.subtotalMinor);
          const added = receipt.taxInclusive ? 0 : receipt.taxMinor;
          expect(receipt.subtotalMinor + receipt.serviceMinor + added).toBe(receipt.ownTotalMinor);
          if (receipt.splitMode === 'by_person') {
            expect(receipt.totalMinor).toBe(receipt.ownTotalMinor);
          }
          parts += receipt.totalMinor;
        }
        // Everybody's receipts together come to the bill.
        expect(parts).toBe(kept.bill.totalMinor);
      }),
    );
  });

  it('names nobody who paid where each phone orders on its own (ADR-067)', () => {
    expect(receiptOf(document({}, { groupOrdering: false }), NOUR, 'en')).toMatchObject({
      status: 'covered_by',
      coveredBy: [],
    });
  });

  it('names the restaurant’s language now, which the kept bill does not hold', () => {
    const kept = document({}, { closedAt: '2026-12-24T20:00:00.000Z' });
    expect(JSON.stringify(kept)).not.toContain('defaultLocale');
    expect(receiptOf(kept, NOUR, 'ar')?.restaurant).toEqual({
      name: { en: 'Beit Tayta' },
      timezone: 'Asia/Beirut',
      defaultLocale: 'ar',
    });
  });

  it('is there for someone who only pays a part of an equal split', () => {
    const equal = document({ splitMode: 'equal', includeEveryone: true, payments: [] });
    expect(receiptOf(equal, KARIM, 'en')).toMatchObject({
      lines: [],
      ownTotalMinor: 0,
      splitMode: 'equal',
    });
    expect(receiptOf(equal, KARIM, 'en')?.totalMinor).toBeGreaterThan(0);
  });

  it('leaves out what was given back to someone who had paid more', () => {
    const over = document(
      {
        items: [],
        payments: [
          {
            id: id(6),
            payerId: NOUR,
            allocations: [{ participantId: NOUR, amountMinor: 305 }],
            voided: false,
          },
        ],
      },
      { dishes: [] },
    );
    expect(receiptOf(over, NOUR, 'en')).toMatchObject({
      totalMinor: 0,
      paidMinor: 0,
      status: 'paid',
    });
  });

  it('is null for someone with nothing on the bill, and for a stranger', () => {
    expect(receiptOf(document(), KARIM, 'en')).toBeNull();
    expect(receiptOf(document(), id(8), 'en')).toBeNull();
  });
});

describe('what is kept of a closed table', () => {
  it('reads back as it was written', () => {
    const kept = document({}, { closedAt: '2026-12-24T21:00:00.000Z' });
    expect(billDocumentSchema.parse(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });

  it('opens receipts for 30 days after the close, or after an open table began', () => {
    const openedAt = new Date('2026-12-01T18:00:00.000Z');
    const closedAt = new Date('2026-12-01T21:00:00.000Z');
    const last = closedAt.getTime() + RECEIPT_VALID_DAYS * 86_400_000;
    expect(receiptsExpired({ openedAt, closedAt }, new Date(last - 1))).toBe(false);
    expect(receiptsExpired({ openedAt, closedAt }, new Date(last))).toBe(true);
    expect(receiptsExpired({ openedAt, closedAt: null }, closedAt)).toBe(false);
    expect(receiptsExpired({ openedAt, closedAt: null }, new Date(last))).toBe(true);
  });

  it('links to the diner’s receipt page', () => {
    expect(receiptUrl('https://m.radd.test/', 'abc')).toBe('https://m.radd.test/receipt/abc');
  });
});

describe('closeSessionBodySchema', () => {
  it('takes nothing, a forced close with its reason, or money given back', () => {
    for (const body of [
      {},
      { force: false },
      { force: true, reason: 'They left without paying' },
      { overpaidReturned: true },
    ]) {
      expect(closeSessionBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
    }
    for (const body of [
      { force: true },
      { force: true, reason: '  ' },
      { force: true, reason: 'x'.repeat(141) },
      { reason: 'No force' },
      { forced: true },
    ]) {
      expect(closeSessionBodySchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});
