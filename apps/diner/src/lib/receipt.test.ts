import { describe, expect, it } from 'vitest';

import { type Receipt, receiptSchema } from '@radd/shared';

import ar from '../../messages/ar.json';
import en from '../../messages/en.json';
import { isReceiptToken, priceText, receiptView, whatsAppShareUrl } from './receipt';

/** Rami had half a hummus and a large falafel, with 10 % service and no VAT, and paid. */
const PAID: Receipt = {
  restaurant: {
    name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
    timezone: 'Asia/Beirut',
    defaultLocale: 'ar',
  },
  table: { label: '12' },
  displayName: 'Rami',
  openedAt: '2026-12-23T18:05:00.000Z',
  closedAt: '2026-12-23T22:30:00.000Z',
  currency: 'USD',
  lbpRate: 89_500,
  lines: [
    {
      quantity: 1,
      name: { en: 'Hummus', ar: 'حمص' },
      variantName: null,
      options: [],
      weight: 1,
      totalWeight: 2,
      amountMinor: 301,
    },
    {
      quantity: 2,
      name: { en: 'Falafel', ar: 'فلافل' },
      variantName: { en: 'Large' },
      options: [{ en: 'Extra tahini', ar: 'طحينة إضافية' }],
      weight: 1,
      totalWeight: 1,
      amountMinor: 900,
    },
  ],
  itemsMinor: 1201,
  discountMinor: 0,
  subtotalMinor: 1201,
  serviceMinor: 120,
  taxMinor: 0,
  taxInclusive: true,
  ownTotalMinor: 1321,
  splitMode: 'by_person',
  totalMinor: 1321,
  secondary: { currency: 'LBP', minor: 1_180_000 },
  paidMinor: 1321,
  dueMinor: 0,
  status: 'paid',
  coveredBy: [],
};

const kinds = (receipt: Receipt) => receiptView(receipt, 'en').sums.map(({ kind }) => kind);

describe('receiptView', () => {
  it('is made from an answer the API can give', () => {
    expect(receiptSchema.parse(PAID)).toEqual(PAID);
  });

  it('shows a person’s dishes, parts, sums and total in English', () => {
    expect(receiptView(PAID, 'en')).toEqual({
      restaurant: 'Beit Tayta',
      tableLabel: '12',
      displayName: 'Rami',
      // The close, in the restaurant's time zone: already the next day there.
      when: expect.stringMatching(/^Dec 24, 2026, 12:30\sAM$/) as string,
      isFinal: true,
      lines: [
        { part: '½', quantity: 1, name: 'Hummus', details: [], amount: '$3.01' },
        {
          part: null,
          quantity: 2,
          name: 'Falafel',
          details: ['Large', 'Extra tahini'],
          amount: '$9.00',
        },
      ],
      sums: [
        { kind: 'subtotal', amount: '$12.01' },
        { kind: 'service', amount: '$1.20' },
      ],
      byPerson: true,
      total: { primary: '$13.21', secondary: '1,180,000 LBP' },
      status: 'paid',
      coveredBy: '',
      paidAndLeft: null,
      rate: '89,500',
    });
  });

  it('shows it in Arabic with Western digits, and a name with no Arabic in what it has', () => {
    const view = receiptView(PAID, 'ar');
    expect(view.restaurant).toBe('بيت تيتا');
    expect(view.lines[1]).toMatchObject({ name: 'فلافل', details: ['Large', 'طحينة إضافية'] });
    expect(view.total.secondary).toBe('1,180,000 ل.ل.');
    expect(view.when).toMatch(/2026/);
    expect(view.when).not.toMatch(/[٠-٩]/);
  });

  it('says the table is still open, with the time it opened', () => {
    const view = receiptView({ ...PAID, closedAt: null }, 'en');
    expect(view.isFinal).toBe(false);
    expect(view.when).toMatch(/^Dec 23, 2026, 8:05\sPM$/);
  });

  it('leaves out sums that say nothing', () => {
    expect(kinds(PAID)).toEqual(['subtotal', 'service']);
    // No service: the total says it all.
    expect(kinds({ ...PAID, serviceMinor: 0, ownTotalMinor: 1201, totalMinor: 1201 })).toEqual([]);
    expect(
      receiptView(
        {
          ...PAID,
          discountMinor: 201,
          subtotalMinor: 1000,
          serviceMinor: 100,
          ownTotalMinor: 1100,
          totalMinor: 1100,
        },
        'en',
      ).sums,
    ).toEqual([
      { kind: 'discount', amount: '-$2.01' },
      { kind: 'subtotal', amount: '$10.00' },
      { kind: 'service', amount: '$1.00' },
    ]);
  });

  it('says VAT as the bill does: a line added on top, or what the prices hold (the owner)', () => {
    const onTop: Receipt = {
      ...PAID,
      taxMinor: 145,
      taxInclusive: false,
      ownTotalMinor: 1466,
      totalMinor: 1466,
    };
    // $12.01 + $1.20 + $1.45 is the total: every cent of it is on the receipt.
    expect(receiptView(onTop, 'en')).toMatchObject({
      sums: [
        { kind: 'subtotal', amount: '$12.01' },
        { kind: 'service', amount: '$1.20' },
        { kind: 'taxAdded', amount: '$1.45' },
      ],
      total: { primary: '$14.66' },
    });
    const inside: Receipt = { ...PAID, taxMinor: 131 };
    expect(receiptView(inside, 'en')).toMatchObject({
      sums: [{ kind: 'subtotal' }, { kind: 'service' }, { kind: 'taxIncluded', amount: '$1.31' }],
      total: { primary: '$13.21' },
    });
    // Nothing on top of the dishes: only what the total holds.
    const plain = { ...inside, serviceMinor: 0, ownTotalMinor: 1201, totalMinor: 1201 };
    expect(kinds(plain)).toEqual(['taxIncluded']);
    // Another split: the VAT is on what they had, so an added one comes before it.
    expect(kinds({ ...onTop, splitMode: 'equal', totalMinor: 1000 })).toEqual([
      'subtotal',
      'service',
      'taxAdded',
      'had',
    ]);
    expect(kinds({ ...inside, splitMode: 'equal', totalMinor: 1000 })).toEqual([
      'subtotal',
      'service',
      'had',
      'taxIncluded',
    ]);
  });

  it('shows what they had beside their part when the table split another way', () => {
    const equal: Receipt = { ...PAID, splitMode: 'equal', totalMinor: 1000 };
    expect(receiptView(equal, 'en')).toMatchObject({
      byPerson: false,
      sums: [{ kind: 'subtotal' }, { kind: 'service' }, { kind: 'had', amount: '$13.21' }],
      total: { primary: '$10.00' },
    });
    // Someone who had nothing and pays a part all the same: only their part.
    const nothing: Receipt = {
      ...equal,
      lines: [],
      itemsMinor: 0,
      subtotalMinor: 0,
      serviceMinor: 0,
      ownTotalMinor: 0,
    };
    expect(receiptView(nothing, 'en')).toMatchObject({ lines: [], sums: [], byPerson: false });
  });

  it('names who paid, and says what is left of a part paid in part', () => {
    const covered = receiptView(
      { ...PAID, status: 'covered_by', coveredBy: ['Nour', 'Lina'] },
      'en',
    );
    expect(covered.coveredBy).toBe('Nour and Lina');
    const partial: Receipt = { ...PAID, status: 'partial', paidMinor: 1000, dueMinor: 321 };
    expect(receiptView(partial, 'en').paidAndLeft).toEqual({ paid: '$10.00', left: '$3.21' });
    expect(
      receiptView({ ...PAID, status: 'unpaid', paidMinor: 0, dueMinor: 1321 }, 'en').paidAndLeft,
    ).toBeNull();
  });

  it('names no rate where the restaurant shows one currency', () => {
    expect(receiptView({ ...PAID, secondary: null }, 'en')).toMatchObject({
      total: { primary: '$13.21', secondary: null },
      rate: null,
    });
  });
});

describe('sharing on WhatsApp', () => {
  it('carries the summary and the link, the link last and whole', () => {
    const link = `https://m.radd.test/receipt/${'a'.repeat(86)}`;
    const url = new URL(whatsAppShareUrl(['Tom & Jerry’s #1, 50% off?', 'رامي: $5.00'], link));
    expect(url.origin + url.pathname).toBe('https://wa.me/');
    // Nothing of a restaurant's name can add to the address: it is all one `text`.
    expect([...url.searchParams.keys()]).toEqual(['text']);
    expect(url.hash).toBe('');
    expect(url.searchParams.get('text')).toBe(`Tom & Jerry’s #1, 50% off?\nرامي: $5.00\n${link}`);
  });

  it('writes both currencies on one line', () => {
    expect(priceText({ primary: '$6.05', secondary: '540,000 LBP' })).toBe('$6.05 (540,000 LBP)');
    expect(priceText({ primary: '$6.05', secondary: null })).toBe('$6.05');
  });
});

describe('the words of a receipt', () => {
  it('name VAT as the Bill tab does, in both languages (the owner, 2026-12-24)', () => {
    for (const { receipt, table } of [en, ar]) {
      expect(receipt.taxIncluded).toBe(table.bill.taxIncluded);
      expect(table.bill.taxAdded.startsWith(receipt.taxAdded)).toBe(true);
    }
  });
});

describe('isReceiptToken', () => {
  it('takes the API’s shape only, so a stray address never reaches the API', () => {
    expect(isReceiptToken('Ab-_9'.repeat(17) + 'x')).toBe(true);
    for (const value of ['', 'a'.repeat(85), 'a'.repeat(87), `${'a'.repeat(85)}/`, '..']) {
      expect(isReceiptToken(value), value).toBe(false);
    }
  });
});
