import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import { createElement as h, type ReactElement } from 'react';

import {
  type BillDocument,
  formatLbpRate,
  formatMoney,
  hasReceipt,
  type LocalizedText,
  type PaymentMethod,
  type ReceiptPdfLanguage,
} from '@radd/shared';

import { PDF_FONTS, pdfText, registerPdfFonts } from '../common/pdf-fonts';

/**
 * A table's whole bill to print (P5-T04.a, ADR-073), in English or Arabic: the dishes, the total in
 * both currencies, each person's part and how it was paid. One long page as wide as a receipt
 * printer's roll (80 mm), which an office printer prints too.
 *
 * It says its VAT as the bill on the screens does (the owner, 2026-12-24). The tip and the cash that
 * changed hands are staff's business and are not on it.
 */

const WORDS = {
  en: {
    bill: 'Bill',
    receipt: 'Receipt',
    table: (label: string) => `Table ${label}`,
    discount: 'Discount',
    subtotal: 'Subtotal',
    service: (percent: string) => `Service (${percent}%)`,
    taxAdded: (percent: string | null) => (percent === null ? 'VAT' : `VAT (${percent}%)`),
    taxIncluded: 'incl. VAT',
    total: 'Total',
    rate: (rate: string) => `LBP amounts use ${rate} to the dollar.`,
    people: 'Each person’s part',
    status: { unpaid: 'Unpaid', partial: 'Partly paid', paid: 'Paid' },
    coveredBy: (names: string) => `Covered by ${names}`,
    payments: 'Payments',
    left: 'Left to pay',
    giveBack: 'To give back',
    and: ', ',
    method: {
      cash: 'Cash',
      card: 'Card',
      whish: 'Whish',
      omt: 'OMT',
      bank_transfer: 'Bank transfer',
      other: 'Another way',
    },
  },
  ar: {
    bill: 'الحساب',
    receipt: 'إيصال',
    table: (label: string) => `الطاولة ${label}`,
    discount: 'حسم',
    subtotal: 'المجموع الفرعي',
    service: (percent: string) => `الخدمة (${percent}%)`,
    taxAdded: (percent: string | null) =>
      percent === null ? 'ضريبة القيمة المضافة' : `ضريبة القيمة المضافة (${percent}%)`,
    taxIncluded: 'منها ضريبة القيمة المضافة',
    total: 'المجموع',
    rate: (rate: string) => `المبالغ بالليرة محسوبة على ${rate} للدولار.`,
    people: 'حصّة كل شخص',
    status: { unpaid: 'غير مدفوع', partial: 'مدفوع جزئيًا', paid: 'مدفوع' },
    coveredBy: (names: string) => `على حساب ${names}`,
    payments: 'الدفعات',
    left: 'المتبقّي',
    giveBack: 'للإعادة',
    and: '، ',
    method: {
      cash: 'نقدًا',
      card: 'بطاقة',
      whish: 'Whish',
      omt: 'OMT',
      bank_transfer: 'تحويل مصرفي',
      other: 'طريقة أخرى',
    },
  },
} as const satisfies Record<ReceiptPdfLanguage, unknown>;

/** A line of the print: words on one side, an amount on the other. */
interface Row {
  label: string;
  amount: string | null;
  /** Smaller words under the label. */
  notes: string[];
  strong?: boolean;
}

/** Everything the print says, in its order, so it is tested without reading a PDF. */
export interface ReceiptPrint {
  title: string;
  restaurant: string;
  table: string;
  date: string;
  dishes: Row[];
  totals: Row[];
  rate: string | null;
  people: { title: string; rows: Row[] } | null;
  payments: { title: string; rows: Row[] } | null;
}

function nameIn(text: LocalizedText, language: ReceiptPdfLanguage): string {
  return text[language] ?? text.en ?? text.ar ?? text.fr ?? '';
}

/** Basis points as a percentage: 1000 → "10", 1250 → "12.5". */
const percent = (bps: number): string => String(bps / 100);

const drawer = (method: PaymentMethod) =>
  method === 'cash_usd' || method === 'cash_lbp' ? 'cash' : method;

export function receiptPrint(
  document: BillDocument,
  language: ReceiptPdfLanguage,
  now: Date,
): ReceiptPrint {
  const words = WORDS[language];
  const { bill } = document;
  const money = (amount: number) => formatMoney(amount, bill.currency, language);
  const row = (label: string, amount: number, extra: Partial<Row> = {}): Row => ({
    label,
    amount: money(amount),
    notes: [],
    ...extra,
  });

  const lines = new Map(bill.lines.map((line) => [line.itemId, line]));
  const dishes = document.dishes.flatMap((dish) => {
    const line = lines.get(dish.itemId);
    if (!line) return [];
    const chosen = [dish.variantName, ...dish.options].flatMap((text) =>
      text ? [nameIn(text, language)] : [],
    );
    return [
      row(`${String(dish.quantity)}× ${nameIn(dish.name, language)}`, line.grossMinor, {
        notes: chosen,
      }),
      ...(line.discountMinor > 0 ? [row(words.discount, -line.discountMinor)] : []),
    ];
  });

  const taxPercent = document.taxBps === undefined ? null : percent(document.taxBps);
  const totals = [
    ...(bill.discountMinor > 0 ? [row(words.discount, -bill.discountMinor)] : []),
    ...(bill.subtotalMinor === bill.totalMinor ? [] : [row(words.subtotal, bill.subtotalMinor)]),
    ...(bill.serviceMinor > 0
      ? [row(words.service(percent(document.serviceBps)), bill.serviceMinor)]
      : []),
    ...(bill.taxMinor > 0
      ? [row(bill.taxInclusive ? words.taxIncluded : words.taxAdded(taxPercent), bill.taxMinor)]
      : []),
    row(words.total, bill.totalMinor, { strong: true }),
    ...(bill.secondary
      ? [
          {
            label: '',
            amount: formatMoney(bill.secondary.minor, bill.secondary.currency, language),
            notes: [],
          },
        ]
      : []),
  ];

  const names = new Map(document.people.map((person) => [person.id, person.displayName]));
  const people = bill.people.filter(hasReceipt).map((card) => {
    const covered = card.coveredByIds.flatMap((id) => names.get(id) ?? []);
    const status =
      card.status === 'covered_by'
        ? words.coveredBy(covered.join(words.and))
        : words.status[card.status];
    return row(names.get(card.participantId) ?? '', card.totalMinor, { notes: [status] });
  });

  const paid = new Map<keyof typeof words.method, number>();
  for (const { method, amountMinor } of document.payments) {
    paid.set(drawer(method), (paid.get(drawer(method)) ?? 0) + amountMinor);
  }
  const payments = [
    ...[...paid].map(([method, amount]) => row(words.method[method], amount)),
    ...(bill.dueMinor > 0 && paid.size > 0
      ? [row(words.left, bill.dueMinor, { strong: true })]
      : []),
    ...(bill.overpaidMinor > 0 ? [row(words.giveBack, bill.overpaidMinor)] : []),
  ];

  return {
    title: document.closedAt === null ? words.bill : words.receipt,
    restaurant: nameIn(document.restaurant.name, language),
    table: words.table(document.table.label),
    date: new Intl.DateTimeFormat('en-GB', {
      // In Arabic, digits alone: a month's name would turn the date's order around.
      dateStyle: language === 'ar' ? 'short' : 'medium',
      timeStyle: 'short',
      timeZone: document.restaurant.timezone,
    }).format(document.closedAt === null ? now : new Date(document.closedAt)),
    dishes,
    totals,
    rate: bill.secondary ? words.rate(formatLbpRate(document.lbpRate)) : null,
    people: people.length > 1 ? { title: words.people, rows: people } : null,
    payments: payments.length > 0 ? { title: words.payments, rows: payments } : null,
  };
}

// 80 mm in points (1 mm ≈ 2.835 pt); the page is as long as the bill.
const ROLL_WIDTH = 226.77;

const styles = StyleSheet.create({
  page: { fontFamily: PDF_FONTS, color: '#111111', fontSize: 9, padding: 14 },
  centred: { textAlign: 'center' },
  restaurant: { fontSize: 14, fontWeight: 600, textAlign: 'center' },
  title: { fontSize: 11, fontWeight: 600, textAlign: 'center', marginTop: 4 },
  section: { borderTopWidth: 0.75, borderTopColor: '#999999', marginTop: 8, paddingTop: 6 },
  heading: { fontWeight: 600, marginBottom: 3 },
  row: { justifyContent: 'space-between', marginBottom: 3 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  notes: { fontSize: 8, color: '#555555' },
  strong: { fontSize: 11, fontWeight: 600 },
  small: { fontSize: 8, color: '#555555', marginTop: 4 },
});

export async function renderReceiptPdf(
  document: BillDocument,
  language: ReceiptPdfLanguage,
  now: Date,
): Promise<Buffer> {
  registerPdfFonts();
  const print = receiptPrint(document, language, now);
  const rtl = language === 'ar';
  const side = { textAlign: rtl ? 'right' : 'left', direction: rtl ? 'rtl' : 'ltr' } as const;

  const rowView = ({ label, amount, notes, strong }: Row, key: number): ReactElement =>
    h(
      View,
      {
        key,
        wrap: false,
        style: [styles.row, { flexDirection: rtl ? ('row-reverse' as const) : ('row' as const) }],
      },
      h(
        View,
        { style: styles.words },
        h(Text, { style: [side, ...(strong ? [styles.strong] : [])] }, pdfText(label)),
        ...notes.map((note, i) => h(Text, { key: i, style: [styles.notes, side] }, pdfText(note))),
      ),
      amount === null ? null : h(Text, { style: strong ? styles.strong : {} }, amount),
    );
  const section = (key: string, rows: Row[], title?: string): ReactElement =>
    h(
      View,
      { key, style: styles.section },
      title === undefined ? null : h(Text, { style: [styles.heading, side] }, title),
      ...rows.map(rowView),
    );

  return renderToBuffer(
    h(
      Document,
      { title: print.title, creator: 'Radd Menu', producer: 'Radd Menu', language },
      h(
        Page,
        { size: { width: ROLL_WIDTH }, style: styles.page },
        h(Text, { style: styles.restaurant }, pdfText(print.restaurant)),
        h(Text, { style: styles.title }, print.title),
        h(Text, { style: styles.centred }, pdfText(print.table)),
        h(Text, { style: styles.centred }, print.date),
        section('dishes', print.dishes),
        section('totals', print.totals),
        print.rate === null ? null : h(Text, { style: [styles.small, side] }, print.rate),
        print.people && section('people', print.people.rows, print.people.title),
        print.payments && section('payments', print.payments.rows, print.payments.title),
      ),
    ),
  );
}
