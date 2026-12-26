import { describe, expect, it } from 'vitest';

import { type BillDocument, computeBill } from '@radd/shared';

import { receiptPrint, renderReceiptPdf } from './receipt-pdf';

const id = (n: number) => `01900000-0000-7000-8000-00000000000${String(n)}`;
const RAMI = id(1);
const NOUR = id(2);
const GRILL = id(4);
const HUMMUS = id(5);
const NOW = new Date('2026-12-24T19:30:00.000Z');

/** Rami's grill and a hummus he shares with Nour; Rami pays for both. */
function document(
  tax: { inclusive: boolean },
  overrides: Partial<BillDocument> = {},
): BillDocument {
  const bill = computeBill({
    currency: 'USD',
    participants: [
      { id: RAMI, joinedAt: '2026-12-24T18:00:00.000Z', status: 'active' },
      { id: NOUR, joinedAt: '2026-12-24T18:01:00.000Z', status: 'active' },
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
    discounts: [{ scope: 'item', targetId: GRILL, type: 'percent', value: 1_000 }],
    serviceBps: 1_000,
    taxBps: 1_100,
    taxInclusive: tax.inclusive,
    taxAppliesToService: true,
    secondary: { rate: 89_500, step: 5_000, mode: 'nearest' },
    splitMode: 'by_person',
    includeEveryone: false,
    customAmounts: null,
    payments: tax.inclusive
      ? [
          {
            id: id(6),
            payerId: RAMI,
            allocations: [
              { participantId: RAMI, amountMinor: 1_760 },
              { participantId: NOUR, amountMinor: 275 },
            ],
            voided: false,
          },
        ]
      : [],
  });
  return {
    v: 1,
    sessionId: id(9),
    restaurant: { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, timezone: 'Asia/Beirut' },
    table: { label: '5' },
    groupOrdering: true,
    openedAt: '2026-12-24T18:00:00.000Z',
    closedAt: '2026-12-24T23:30:00.000Z',
    lbpRate: 89_500,
    serviceBps: 1_000,
    taxBps: 1_100,
    people: [
      { id: RAMI, displayName: 'Rami' },
      { id: NOUR, displayName: 'نور' },
    ],
    dishes: [
      {
        itemId: GRILL,
        quantity: 1,
        name: { en: 'Mixed grill', ar: 'مشاوي مشكّلة' },
        variantName: { en: 'Large', ar: 'كبير' },
        options: [{ en: 'Extra garlic', ar: 'ثوم إضافي' }],
      },
      { itemId: HUMMUS, quantity: 2, name: { en: 'Hummus' }, variantName: null, options: [] },
    ],
    payments: tax.inclusive ? [{ method: 'cash_usd', amountMinor: 2_035 }] : [],
    bill,
    ...overrides,
  };
}

describe('the bill to print (P5-T04.a, ADR-073)', () => {
  it('says the dishes, the total in both currencies, each person’s part and the payments', () => {
    const print = receiptPrint(document({ inclusive: true }), 'en', NOW);
    expect(print).toMatchObject({
      title: 'Receipt',
      restaurant: 'Beit Tayta',
      table: 'Table 5',
      // Closed at 1:30 the next morning in Beirut.
      date: '25 Dec 2026, 01:30',
      rate: 'LBP amounts use 89,500 to the dollar.',
    });
    expect(print.dishes.map(({ label, amount, notes }) => [label, amount, notes])).toEqual([
      ['1× Mixed grill', '$15.00', ['Large', 'Extra garlic']],
      ['Discount', '-$1.50', []],
      ['2× Hummus', '$5.00', []],
    ]);
    expect(print.totals.map(({ label, amount }) => [label, amount])).toEqual([
      ['Subtotal', '$18.50'],
      ['Service (10%)', '$1.85'],
      ['incl. VAT', '$2.02'],
      ['Total', '$20.35'],
      ['', '1,820,000 LBP'],
    ]);
    expect(print.people?.rows.map(({ label, amount, notes }) => [label, amount, notes])).toEqual([
      ['Rami', '$17.60', ['Paid']],
      ['نور', '$2.75', ['Covered by Rami']],
    ]);
    expect(print.payments?.rows).toEqual([{ label: 'Cash', amount: '$20.35', notes: [] }]);
  });

  it('is in Arabic too, with a name in the language it has', () => {
    const print = receiptPrint(document({ inclusive: true }), 'ar', NOW);
    expect(print).toMatchObject({ title: 'إيصال', restaurant: 'بيت تيتا', table: 'الطاولة 5' });
    // Digits alone, so the date keeps its order among Arabic words.
    expect(print.date).toBe('25/12/2026, 01:30');
    expect(print.dishes.map((row) => row.label)).toEqual(['1× مشاوي مشكّلة', 'حسم', '2× Hummus']);
    expect(print.totals.at(-1)?.amount).toBe('1,820,000 ل.ل.');
    expect(print.people?.rows[1]?.notes).toEqual(['على حساب Rami']);
  });

  it('is a bill while the table is open, with the hour it is printed at and nothing paid', () => {
    const print = receiptPrint(document({ inclusive: false }, { closedAt: null }), 'en', NOW);
    expect(print).toMatchObject({ title: 'Bill', date: '24 Dec 2026, 21:30', payments: null });
    expect(print.people?.rows.map((row) => row.notes)).toEqual([['Unpaid'], ['Unpaid']]);
  });

  it('says VAT added on top on a line of its own, so the lines come to the total (the owner)', () => {
    const added = receiptPrint(document({ inclusive: false }), 'en', NOW);
    expect(added.totals.map(({ label, amount }) => [label, amount]).slice(0, 4)).toEqual([
      ['Subtotal', '$18.50'],
      ['Service (10%)', '$1.85'],
      // 11 % on both.
      ['VAT (11%)', '$2.24'],
      ['Total', '$22.59'],
    ]);
    const labels = (inclusive: boolean) =>
      receiptPrint(document({ inclusive }), 'ar', NOW).totals.map((row) => row.label);
    expect(labels(false)).toContain('ضريبة القيمة المضافة (11%)');
    expect(labels(true)).toContain('منها ضريبة القيمة المضافة');
    // A bill kept before its rate was: the line without it.
    const older = receiptPrint(document({ inclusive: false }, { taxBps: undefined }), 'en', NOW);
    expect(older.totals.map((row) => row.label)).toContain('VAT');
  });

  it('draws whatever names people and dishes have (security review of Phase 5, L5)', async () => {
    // Everything `participantNameSchema` lets through: a name must never stop a table's print.
    const names = [
      '👨‍👩‍👧‍👦👨‍👩‍👧‍👦',
      '🇱🇧🏳️‍🌈1️⃣',
      '\u200B',
      '\u00AD\u00AD',
      '\u00ADRami',
      'Ra\u00ADmi',
      'e\u0301\u0302\u0303\u0304\u0305\u0306',
      '\u0301\u0301',
      'ـــــــــــــ',
      'رامي Rami رامي',
      '\u061C\u200Dلا',
      'नमस्ते ไทย 汉字',
      '\uFFFD\uFFFE\uFFFF',
      '\u{E000}\u{10FFFF}',
      'WWWWWWWWWWWWWWWWWWWWWWWW',
      '=1+1 <b>&amp;',
    ];
    const plain = document({ inclusive: true });
    const broken: string[] = [];
    for (const name of names) {
      for (const language of ['en', 'ar'] as const) {
        const odd: BillDocument = {
          ...plain,
          restaurant: { ...plain.restaurant, name: { en: name } },
          table: { label: name },
          people: plain.people.map((person) => ({ ...person, displayName: name })),
          dishes: plain.dishes.map((dish) => ({
            ...dish,
            name: { en: name },
            options: [{ en: name }],
          })),
        };
        const start = await renderReceiptPdf(odd, language, NOW).then(
          (pdf) => pdf.subarray(0, 5).toString('latin1'),
          (error: unknown) => String(error),
        );
        if (start !== '%PDF-') broken.push(`${language} ${JSON.stringify(name)}: ${start}`);
      }
    }
    expect(broken).toEqual([]);
  }, 60_000);

  it('draws a one-page PDF with both scripts’ fonts inside', async () => {
    for (const language of ['en', 'ar'] as const) {
      const pdf = (await renderReceiptPdf(document({ inclusive: true }), language, NOW)).toString(
        'latin1',
      );
      expect(pdf.slice(0, 5)).toBe('%PDF-');
      expect(pdf.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1);
      const fonts = new Set(pdf.match(/\/BaseFont \/[A-Z]{6}\+[^\s/]+/g));
      expect(fonts.size).toBeGreaterThanOrEqual(2);
      expect(pdf).toContain('/FontFile2');
    }
  });
});
