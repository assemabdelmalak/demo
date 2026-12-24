import { type Receipt, shareFraction } from '@radd/shared';
import { type BillPersonStatus } from '@radd/shared/billing';
import { type Locale } from '@radd/shared/i18n';
import { formatLbpRate, formatMoney, type FormattedPrice } from '@radd/shared/money';

import { pickText } from './preview';

/**
 * A person's receipt as its page shows it (P5-T04.b, ADR-073): the API's answer in the reader's
 * language. Every amount is the server's.
 */

/** A receipt link's token as the API makes it (`receipt-token.ts`): anything else is no receipt. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{86}$/;

export function isReceiptToken(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

/** The sums between the dishes and the total, each only when it says something. */
export type ReceiptSum = 'discount' | 'subtotal' | 'service' | 'taxAdded' | 'had' | 'taxIncluded';

export interface ReceiptLineView {
  /** "⅓" of a shared dish; null when it was theirs alone. */
  part: string | null;
  quantity: number;
  name: string;
  /** The size and choices. */
  details: string[];
  amount: string;
}

export interface ReceiptView {
  restaurant: string;
  tableLabel: string;
  displayName: string;
  /** When the table closed; while it is open, when it opened. In the restaurant's time zone. */
  when: string;
  /** False while the table is open: the receipt can still change. */
  isFinal: boolean;
  lines: ReceiptLineView[];
  sums: { kind: ReceiptSum; amount: string }[];
  /** False where the table split the bill another way: the total is then their part of it. */
  byPerson: boolean;
  total: FormattedPrice;
  status: BillPersonStatus;
  /** Who paid for them, as one text; empty when nobody did or it is not theirs to know. */
  coveredBy: string;
  /** What was paid and what is left, when only some of it was paid. */
  paidAndLeft: { paid: string; left: string } | null;
  /** LBP per dollar, when the total shows both currencies. */
  rate: string | null;
}

/** Restaurants write English or Arabic first; a name in neither shows in what it has. */
const FALLBACK_LOCALE: Locale = 'en';

function formatWhen(iso: string, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(`${locale}-u-nu-latn`, {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

/**
 * The sums under the dishes, in the Bill tab's order. They come to the total: VAT a restaurant adds
 * on top of its prices has its own line, and VAT inside them is only named (the owner, 2026-12-24).
 */
function receiptSums(receipt: Receipt, base: (minor: number) => string): ReceiptView['sums'] {
  if (receipt.lines.length === 0) return [];
  const byPerson = receipt.splitMode === 'by_person';
  const sums: ReceiptView['sums'] = [];
  if (receipt.discountMinor > 0) {
    sums.push({ kind: 'discount', amount: base(-receipt.discountMinor) });
  }
  // The total says it already when nothing comes on top.
  if (receipt.subtotalMinor !== receipt.ownTotalMinor) {
    sums.push({ kind: 'subtotal', amount: base(receipt.subtotalMinor) });
  }
  if (receipt.serviceMinor > 0) {
    sums.push({ kind: 'service', amount: base(receipt.serviceMinor) });
  }
  if (receipt.taxMinor > 0 && !receipt.taxInclusive) {
    sums.push({ kind: 'taxAdded', amount: base(receipt.taxMinor) });
  }
  if (!byPerson) sums.push({ kind: 'had', amount: base(receipt.ownTotalMinor) });
  if (receipt.taxMinor > 0 && receipt.taxInclusive) {
    sums.push({ kind: 'taxIncluded', amount: base(receipt.taxMinor) });
  }
  return sums;
}

export function receiptView(receipt: Receipt, locale: Locale): ReceiptView {
  const { currency, restaurant, secondary, closedAt, openedAt } = receipt;
  const base = (minor: number) => formatMoney(minor, currency, locale);
  const nameOf = (text: Receipt['restaurant']['name']) => pickText(text, locale, FALLBACK_LOCALE);
  return {
    restaurant: nameOf(restaurant.name),
    tableLabel: receipt.table.label,
    displayName: receipt.displayName,
    when: formatWhen(closedAt ?? openedAt, locale, restaurant.timezone),
    isFinal: closedAt !== null,
    lines: receipt.lines.map((line) => ({
      part:
        line.weight === line.totalWeight ? null : shareFraction(line.weight, line.totalWeight).text,
      quantity: line.quantity,
      name: nameOf(line.name),
      details: [...(line.variantName ? [line.variantName] : []), ...line.options]
        .map(nameOf)
        .filter((text) => text !== ''),
      amount: base(line.amountMinor),
    })),
    sums: receiptSums(receipt, base),
    byPerson: receipt.splitMode === 'by_person',
    total: {
      primary: base(receipt.totalMinor),
      secondary: secondary ? formatMoney(secondary.minor, secondary.currency, locale) : null,
    },
    status: receipt.status,
    coveredBy: new Intl.ListFormat(locale).format(receipt.coveredBy),
    paidAndLeft:
      receipt.paidMinor > 0 && receipt.dueMinor > 0
        ? { paid: base(receipt.paidMinor), left: base(receipt.dueMinor) }
        : null,
    rate: secondary ? formatLbpRate(receipt.lbpRate) : null,
  };
}

/** Both currencies in one line of text, for a message: "$6.05 (540,000 LBP)". */
export function priceText({ primary, secondary }: FormattedPrice): string {
  return secondary ? `${primary} (${secondary})` : primary;
}

/**
 * Opens WhatsApp with a message ready to send; the person chooses whom to, and sends it. Nothing
 * is sent from here. The receipt's link goes last, on a line of its own, so WhatsApp links it.
 */
export function whatsAppShareUrl(lines: readonly string[], receiptLink: string): string {
  return `https://wa.me/?text=${encodeURIComponent([...lines, receiptLink].join('\n'))}`;
}
